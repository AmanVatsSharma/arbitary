import { Logger } from '@nestjs/common';
import type { ExchangeType, ExecutionResult, Fill, Order } from '@arb-monitor/shared-types';
import { appConfig } from '../../../config';
import { venueRequest, type FetchLike } from '../http';
import {
  classifyVenueError, KeyCheckError, OrderNotSentError,
  type ExchangeVenue, type KeyPermissions, type OutcomeClass, type VenueCredentials,
} from '../venue';
import { symbolsToQuery } from '../symbol-list';
import { okxHeaders } from './okx-signing';

/** Mainnet only: the base URL is a constant, never a setting or an input. */
export const OKX_BASE_URL = 'https://www.okx.com';

const SETTLE_TRIES = 3;
const SETTLE_WAIT_MS = 300;
/**
 * Top-level codes that mean "OKX could not process this right now" (service unavailable, request timeout, system
 * busy, system error). The order may or may not have reached the matching engine, so they are NOT definitive.
 */
const AMBIGUOUS_CODES = new Set(['50001', '50004', '50013', '50026']);

interface SymbolRules {
  lotSz: string;
  tickSz: string;
  minSz: number;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const decimalsOf = (inc: string): number => (inc.split('.')[1] ?? '').replace(/0+$/, '').length;
const trimZeros = (s: string): string => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);
/** Floor to a multiple of the increment (never up past the balance); the epsilon absorbs binary float noise. */
const floorToStep = (x: number, inc: string): string => {
  const unit = parseFloat(inc);
  return trimZeros((Math.floor(x / unit + 1e-9) * unit).toFixed(decimalsOf(inc)));
};
const roundToStep = (x: number, inc: string): string => {
  const unit = parseFloat(inc);
  return trimZeros((Math.round(x / unit) * unit).toFixed(decimalsOf(inc)));
};

/** BTCUSDT becomes BTC-USDT. Only USDT-quoted symbols are supported (already enforced by the order parser). */
function toVenueSymbol(symbol: string): string | null {
  return /^[A-Z0-9]{2,15}USDT$/.test(symbol) ? `${symbol.slice(0, -4)}-USDT` : null;
}
const fromVenueSymbol = (s: string): string => s.replace('-', '');
/** OKX accepts a client order id of up to 32 letters and digits only, so our "ord_..._xxxxx" loses its underscores. */
const clOrdIdFor = (id: string): string => id.replace(/[^A-Za-z0-9]/g, '').slice(0, 32);

interface OrderState {
  state: string;
  filled: number;
  avgPx: number;
  fee: number;
  feeCcy: string;
}

function parseState(o: unknown): OrderState | null {
  if (!o || typeof o !== 'object') return null;
  const x = o as Record<string, unknown>;
  if (typeof x.state !== 'string') return null;
  return {
    state: x.state,
    filled: num(x.accFillSz),
    avgPx: num(x.avgPx),
    // OKX reports a charged fee as a negative number.
    fee: Math.abs(num(x.fee)),
    feeCcy: typeof x.feeCcy === 'string' ? x.feeCcy : '',
  };
}

function statusOf(s: OrderState): Order['status'] {
  switch (s.state) {
    case 'filled':
      return 'filled';
    case 'partially_filled':
      return 'partially_filled';
    case 'canceled':
    case 'mmp_canceled':
      return s.filled > 0 ? 'partially_filled' : 'cancelled';
    case 'order_failed':
      return s.filled > 0 ? 'partially_filled' : 'failed';
    default:
      return s.filled > 0 ? 'partially_filled' : 'submitted';
  }
}

function toDomain(o: Record<string, unknown>): Order {
  const state = parseState(o);
  const size = num(o.sz);
  const px = num(o.px);
  const created = num(o.cTime) || Date.now();
  const updated = num(o.uTime) || created;
  const venueSymbol = typeof o.instId === 'string' ? o.instId : '';
  return {
    id: o.ordId === undefined ? '' : String(o.ordId),
    exchange: 'okx',
    side: o.side === 'sell' ? 'sell' : 'buy',
    type: o.ordType === 'market' ? 'market' : 'limit',
    size,
    price: px > 0 ? px : undefined,
    status: state ? statusOf(state) : 'submitted',
    requestedSize: size,
    filledSize: state?.filled ?? 0,
    avgFillPrice: state && state.filled > 0 && state.avgPx > 0 ? state.avgPx : undefined,
    createdAt: new Date(created).toISOString(),
    updatedAt: new Date(updated).toISOString(),
    fills: [],
    route: venueSymbol,
    symbol: venueSymbol ? fromVenueSymbol(venueSymbol) : undefined,
  };
}

/**
 * Live spot trading on OKX (REST v5), mainnet only. Credentials (including the passphrase) come from the encrypted
 * store via CredentialsService. Spot orders use tdMode "cash" and, for market orders, tgtCcy "base_ccy" so the size
 * is always in base units (OKX's default for a market buy is the quote amount).
 */
export class OkxVenue implements ExchangeVenue {
  readonly id: ExchangeType = 'okx';
  readonly label = 'OKX';
  private readonly logger = new Logger('OkxVenue');
  private readonly fetchFn: FetchLike;
  private readonly now: () => number;
  private readonly sleep: (ms: number) => Promise<void>;
  private creds: VenueCredentials | null = null;
  /** After the exchange rejects the key, pause signed calls for 60 s instead of hammering it. */
  private authBlockedUntil = 0;
  private readonly rules = new Map<string, SymbolRules>();

  constructor(deps: { fetchFn?: FetchLike; now?: () => number; sleep?: (ms: number) => Promise<void> } = {}) {
    this.fetchFn = deps.fetchFn ?? ((url, init) => fetch(url, init));
    this.now = deps.now ?? Date.now;
    this.sleep = deps.sleep ?? ((ms) => new Promise((r) => setTimeout(r, ms)));
  }

  /** A key without its passphrase cannot sign anything. */
  get isConfigured(): boolean {
    return this.creds !== null && !!this.creds.passphrase;
  }

  configureCredentials(c: VenueCredentials): void {
    this.creds = { apiKey: c.apiKey.trim(), apiSecret: c.apiSecret.trim(), passphrase: c.passphrase };
    this.authBlockedUntil = 0;
  }

  clearCredentials(): void {
    this.creds = null;
    this.authBlockedUntil = 0;
  }

  classifyError(err: unknown): OutcomeClass {
    return classifyVenueError(err);
  }

  // ---------------------------------------------------------------- orders

  async execute(order: Order): Promise<ExecutionResult> {
    this.requireCreds();
    if (!Number.isFinite(order.size) || order.size <= 0) throw new OrderNotSentError('Invalid order size; nothing was sent to OKX.');
    if (order.type === 'limit' && !(Number.isFinite(order.price) && (order.price ?? 0) > 0)) {
      throw new OrderNotSentError('Limit orders need a positive price; nothing was sent to OKX.');
    }
    const symbol = toVenueSymbol(order.symbol ?? '');
    if (!symbol) throw new OrderNotSentError('OKX orders support USDT-quoted symbols such as BTCUSDT; nothing was sent.');

    const rules = await this.rulesFor(symbol);
    const sz = floorToStep(order.size, rules.lotSz);
    if (!(parseFloat(sz) > 0) || parseFloat(sz) < rules.minSz) {
      throw new OrderNotSentError(`The size ${order.size} is below OKX's minimum for ${symbol}; nothing was sent.`);
    }

    const clOrdId = clOrdIdFor(order.id);
    const body: Record<string, string> = {
      instId: symbol,
      tdMode: 'cash',
      side: order.side,
      ordType: order.type,
      sz,
    };
    if (order.type === 'market') body.tgtCcy = 'base_ccy';
    if (order.type === 'limit') body.px = roundToStep(order.price as number, rules.tickSz);
    body.clOrdId = clOrdId;

    let orderId: string;
    try {
      const data = (await this.signed('POST', '/api/v5/trade/order', null, body)) as Array<Record<string, unknown>> | null;
      const first = Array.isArray(data) ? data[0] : undefined;
      if (first && first.sCode !== undefined && String(first.sCode) !== '0') {
        throw new Error(`OKX POST /api/v5/trade/order -> HTTP 400: ${JSON.stringify(first).slice(0, 300)}`);
      }
      orderId = first && first.ordId !== undefined && first.ordId !== null ? String(first.ordId) : '';
      if (!orderId) throw new Error('OKX POST /api/v5/trade/order -> accepted without an order id');
    } catch (err) {
      if (this.classifyError(err) === 'definitive') throw err;
      // Unconfirmed: it may exist. Look it up by our own id; only if found do we carry on.
      const found = await this.signed('GET', '/api/v5/trade/order', { instId: symbol, clOrdId }, null).catch(() => null);
      const row = Array.isArray(found) ? (found[0] as Record<string, unknown> | undefined) : undefined;
      if (!row || row.ordId === undefined || row.ordId === null || String(row.ordId) === '') throw err;
      orderId = String(row.ordId);
    }

    const state = await this.settle(symbol, orderId);
    const filled = state?.filled ?? 0;
    const avg = state && filled > 0 && state.avgPx > 0 ? state.avgPx : order.type === 'limit' ? order.price : undefined;
    const updated: Order = {
      ...order,
      symbol: order.symbol,
      route: symbol,
      status: state ? statusOf(state) : 'submitted',
      filledSize: filled,
      avgFillPrice: filled > 0 ? avg : undefined,
      updatedAt: new Date().toISOString(),
    };

    let fill: Fill | undefined;
    if (filled > 0 && state) {
      fill = {
        id: `okx_${orderId}`,
        orderId,
        exchange: 'okx',
        side: order.side,
        price: avg ?? 0,
        size: filled,
        fee: state.fee,
        feeAsset: state.feeCcy || (order.side === 'buy' ? 'BASE' : 'QUOTE'),
        timestamp: new Date().toISOString(),
      };
      updated.fills = [fill];
    }
    return { order: updated, fill };
  }

  async cancel(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    const symbol = requestedSymbol === undefined ? this.defaultVenueSymbol() : toVenueSymbol(requestedSymbol);
    if (!symbol) return null;
    try {
      const data = (await this.signed('POST', '/api/v5/trade/cancel-order', null, { instId: symbol, ordId: orderId })) as Array<Record<string, unknown>> | null;
      const first = Array.isArray(data) ? data[0] : undefined;
      if (first && first.sCode !== undefined && String(first.sCode) !== '0') {
        this.logger.warn(`Cancel refused for ${orderId}: ${String(first.sMsg ?? first.sCode)}`);
        return null;
      }
    } catch (err) {
      this.logger.warn(`Cancel failed for ${orderId}: ${(err as Error).message}`);
      return null;
    }
    const now = new Date().toISOString();
    return {
      id: orderId, exchange: 'okx', symbol: fromVenueSymbol(symbol), route: symbol, side: 'buy', type: 'limit', size: 0,
      status: 'cancelled', requestedSize: 0, filledSize: 0, fills: [], createdAt: now, updatedAt: now,
    };
  }

  async getOrder(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    const instId = requestedSymbol === undefined ? this.defaultVenueSymbol() : toVenueSymbol(requestedSymbol);
    if (!instId) return null;
    try {
      const data = await this.signed('GET', '/api/v5/trade/order', { instId, ordId: orderId }, null);
      const row = Array.isArray(data) ? data[0] : undefined;
      return row && typeof row === 'object' ? toDomain(row as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  /** One request per instrument; one failing instrument never hides the others. */
  async getOpenOrders(_exchange?: ExchangeType, symbols?: string[]): Promise<Order[]> {
    this.requireCreds();
    const out: Order[] = [];
    for (const plain of symbolsToQuery(symbols, `${appConfig.baseAsset}${appConfig.quoteAsset}`)) {
      const instId = toVenueSymbol(plain);
      if (!instId) continue;
      try {
        const data = await this.signed('GET', '/api/v5/trade/orders-pending', { instType: 'SPOT', instId }, null);
        out.push(...(Array.isArray(data) ? data : []).map((o) => toDomain(o as Record<string, unknown>)));
      } catch (err) {
        this.logger.warn(`getOpenOrders failed for ${instId}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Live balances (the wallet view). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    this.requireCreds();
    try {
      const data = (await this.signed('GET', '/api/v5/account/balance', null, null)) as Array<{ details?: Array<Record<string, unknown>> }> | null;
      const details = Array.isArray(data) ? data[0]?.details ?? [] : [];
      return details
        .map((d) => ({ asset: String(d.ccy ?? ''), free: num(d.availBal), locked: num(d.frozenBal) }))
        .filter((b) => b.free > 0 || b.locked > 0);
    } catch (err) {
      this.logger.warn(`getAccountBalance failed: ${(err as Error).message}`);
      return [];
    }
  }

  // ----------------------------------------------------------- key check

  /** Read-only: never trades, never touches the configured credentials or the auth pause. */
  async validateKey(c: VenueCredentials): Promise<KeyPermissions> {
    let config: Record<string, unknown> | undefined;
    try {
      const data = await this.signedWith(c, 'GET', '/api/v5/account/config', null, null);
      config = Array.isArray(data) ? (data[0] as Record<string, unknown> | undefined) : undefined;
    } catch (err) {
      throw this.keyCheckError(err);
    }
    const perm = String(config?.perm ?? '').split(',').map((p) => p.trim()).filter(Boolean);
    if (!perm.includes('trade')) {
      throw new KeyCheckError('cannot_trade', 'This API key cannot trade on OKX. Enable the "Trade" permission on the key, then connect it again.');
    }
    if (perm.includes('withdraw')) {
      throw new KeyCheckError('withdrawals_enabled', 'This API key can withdraw funds. Remove the "Withdraw" permission on the key in OKX, then connect it again.');
    }
    return {
      spotTrading: true,
      withdrawalsEnabled: false,
      withdrawalsUnknown: false,
      ipRestricted: String(config?.ip ?? '').trim() !== '',
    };
  }

  // ------------------------------------------------------------- internals

  private defaultVenueSymbol(): string {
    return `${appConfig.baseAsset}-${appConfig.quoteAsset}`;
  }

  private requireCreds(): VenueCredentials {
    if (!this.creds || !this.creds.passphrase) throw new OrderNotSentError('OKX is not connected; nothing was sent.');
    return this.creds;
  }

  private async signed(method: 'GET' | 'POST', path: string, query: Record<string, string> | null, body: object | null): Promise<unknown> {
    const creds = this.requireCreds();
    if (this.now() < this.authBlockedUntil) {
      throw new OrderNotSentError('OKX credentials were rejected; signed requests are paused. Reconnect your API keys in Settings.');
    }
    try {
      return await this.signedWith(creds, method, path, query, body);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      if (/HTTP (401|403)\b/.test(msg) || /"code":"501[01]\d"/.test(msg)) {
        this.authBlockedUntil = this.now() + 60_000;
        this.logger.error('OKX rejected the credentials. Pausing signed requests for 60 s; reconnect your API keys in Settings.');
      }
      throw err;
    }
  }

  /**
   * One call. OKX wraps answers as { code: "0", data }: another code is a refusal, reported as HTTP 400, except the
   * gateway and system codes in AMBIGUOUS_CODES, which are reported without an HTTP 4xx so they stay unconfirmed.
   */
  private async signedWith(
    c: VenueCredentials, method: string, path: string, query: Record<string, string> | null, body: object | null,
  ): Promise<unknown> {
    const qs = query ? `?${Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : '';
    const bodyText = body ? JSON.stringify(body) : '';
    const headers = { Accept: 'application/json', ...okxHeaders(c, method, path + qs, bodyText, this.now()) };
    const res = (await venueRequest(this.fetchFn, 'OKX', method, path, `${OKX_BASE_URL}${path}${qs}`, headers, bodyText || undefined)) as
      | { code?: unknown; data?: unknown }
      | null;
    if (res && typeof res === 'object' && 'code' in res) {
      const code = String(res.code);
      if (code !== '0') {
        const first = Array.isArray(res.data) ? (res.data[0] as Record<string, unknown> | undefined) : undefined;
        const inner = first && first.sCode !== undefined ? String(first.sCode) : '';
        if (AMBIGUOUS_CODES.has(code) || AMBIGUOUS_CODES.has(inner)) {
          throw new Error(`OKX ${method} ${path} -> service error ${code}: ${JSON.stringify(res).slice(0, 300)}`);
        }
        throw new Error(`OKX ${method} ${path} -> HTTP 400: ${JSON.stringify(res).slice(0, 300)}`);
      }
      return res.data;
    }
    return res;
  }

  private keyCheckError(err: unknown): KeyCheckError {
    const msg = String((err as Error)?.message ?? err);
    if (/HTTP 4\d\d/.test(msg)) {
      let detail = 'the key was not accepted';
      const m = msg.match(/HTTP \d+: ([\s\S]*)$/);
      try {
        const parsed = JSON.parse(m?.[1] ?? '') as { msg?: unknown };
        if (typeof parsed.msg === 'string' && parsed.msg) detail = parsed.msg.slice(0, 200);
      } catch {
        /* keep the generic text */
      }
      return new KeyCheckError('key_rejected', `OKX rejected the key: ${detail}`);
    }
    return new KeyCheckError('exchange_unreachable', 'Could not reach OKX to verify the key. Try again shortly.');
  }

  /** Size and price rules for an instrument from OKX's public instruments list, cached. Unavailable means the order is not sent. */
  private async rulesFor(symbol: string): Promise<SymbolRules> {
    const hit = this.rules.get(symbol);
    if (hit) return hit;
    let raw: unknown;
    try {
      const path = '/api/v5/public/instruments';
      raw = await venueRequest(
        this.fetchFn, 'OKX', 'GET', path, `${OKX_BASE_URL}${path}?instType=SPOT&instId=${encodeURIComponent(symbol)}`, { Accept: 'application/json' },
      );
    } catch {
      throw new OrderNotSentError(`Could not load OKX's trading rules for ${symbol}; nothing was sent.`);
    }
    const x = (Array.isArray((raw as { data?: unknown })?.data) ? (raw as { data: Array<Record<string, unknown>> }).data[0] : undefined) ?? null;
    const lotSz = typeof x?.lotSz === 'string' ? x.lotSz : '';
    const tickSz = typeof x?.tickSz === 'string' ? x.tickSz : '';
    if (!x || !/^\d+(\.\d+)?$/.test(lotSz) || !/^\d+(\.\d+)?$/.test(tickSz) || parseFloat(lotSz) <= 0 || parseFloat(tickSz) <= 0) {
      throw new OrderNotSentError(`OKX's trading rules for ${symbol} are unavailable or unreadable; nothing was sent.`);
    }
    if (x.state !== 'live') throw new OrderNotSentError(`OKX has ${symbol} trading switched off (${String(x.state)}); nothing was sent.`);
    const rules = { lotSz, tickSz, minSz: num(x.minSz) };
    this.rules.set(symbol, rules);
    return rules;
  }

  /** The order's real state, a few tries. Null when it cannot be read (the order still exists). */
  private async settle(symbol: string, orderId: string): Promise<OrderState | null> {
    for (let i = 0; i < SETTLE_TRIES; i++) {
      try {
        const data = await this.signed('GET', '/api/v5/trade/order', { instId: symbol, ordId: orderId }, null);
        const state = parseState(Array.isArray(data) ? data[0] : null);
        if (state) return state;
      } catch {
        /* try again */
      }
      if (i < SETTLE_TRIES - 1) await this.sleep(SETTLE_WAIT_MS);
    }
    return null;
  }
}
