import { Logger } from '@nestjs/common';
import type { ExchangeType, ExecutionResult, Fill, Order } from '@arb-monitor/shared-types';
import { appConfig } from '../../../config';
import { venueRequest, type FetchLike } from '../http';
import {
  classifyVenueError, KeyCheckError, OrderNotSentError,
  type ExchangeVenue, type KeyPermissions, type OutcomeClass, type VenueCredentials,
} from '../venue';
import { symbolsToQuery } from '../symbol-list';
import { kucoinHeaders } from './kucoin-signing';

/** Mainnet only: the base URL is a constant, never a setting or an input. */
export const KUCOIN_BASE_URL = 'https://api.kucoin.com';

const SETTLE_TRIES = 3;
const SETTLE_WAIT_MS = 300;

interface SymbolRules {
  baseIncrement: string;
  priceIncrement: string;
  baseMinSize: number;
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

interface OrderState {
  dealSize: number;
  dealFunds: number;
  fee: number;
  feeCurrency: string;
  active: boolean;
  cancelExist: boolean;
}

function parseState(o: unknown): OrderState | null {
  if (!o || typeof o !== 'object') return null;
  const x = o as Record<string, unknown>;
  if (x.dealSize === undefined && x.active === undefined) return null;
  return {
    dealSize: num(x.dealSize),
    dealFunds: num(x.dealFunds),
    fee: num(x.fee),
    feeCurrency: typeof x.feeCurrency === 'string' ? x.feeCurrency : '',
    active: x.active === true,
    cancelExist: x.cancelExist === true,
  };
}

function statusOf(s: OrderState): Order['status'] {
  if (s.active) return s.dealSize > 0 ? 'partially_filled' : 'submitted';
  if (s.cancelExist) return s.dealSize > 0 ? 'partially_filled' : 'cancelled';
  return s.dealSize > 0 ? 'filled' : 'cancelled';
}

function toDomain(o: Record<string, unknown>): Order {
  const state = parseState(o);
  const size = num(o.size);
  const deal = state?.dealSize ?? 0;
  const price = num(o.price);
  const created = num(o.createdAt) || Date.now();
  const updated = num(o.lastUpdatedAt) || created;
  const venueSymbol = typeof o.symbol === 'string' ? o.symbol : '';
  return {
    id: o.id === undefined ? '' : String(o.id),
    exchange: 'kucoin',
    side: o.side === 'sell' ? 'sell' : 'buy',
    type: o.type === 'market' ? 'market' : 'limit',
    size,
    price: price > 0 ? price : undefined,
    status: state ? statusOf(state) : 'submitted',
    requestedSize: size,
    filledSize: deal,
    avgFillPrice: state && deal > 0 && state.dealFunds > 0 ? state.dealFunds / deal : undefined,
    createdAt: new Date(created).toISOString(),
    updatedAt: new Date(updated).toISOString(),
    fills: [],
    route: venueSymbol,
    symbol: venueSymbol ? fromVenueSymbol(venueSymbol) : undefined,
  };
}

/**
 * Live spot trading on KuCoin through the current HF order API, mainnet only. Credentials (including the
 * passphrase) come from the encrypted store via CredentialsService. Funds must be in the Spot HF account.
 */
export class KucoinVenue implements ExchangeVenue {
  readonly id: ExchangeType = 'kucoin';
  readonly label = 'KuCoin';
  private readonly logger = new Logger('KucoinVenue');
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
    if (!Number.isFinite(order.size) || order.size <= 0) throw new OrderNotSentError('Invalid order size; nothing was sent to KuCoin.');
    if (order.type === 'limit' && !(Number.isFinite(order.price) && (order.price ?? 0) > 0)) {
      throw new OrderNotSentError('Limit orders need a positive price; nothing was sent to KuCoin.');
    }
    const symbol = toVenueSymbol(order.symbol ?? '');
    if (!symbol) throw new OrderNotSentError(`KuCoin orders support USDT-quoted symbols such as BTCUSDT; nothing was sent.`);

    const rules = await this.rulesFor(symbol);
    const size = floorToStep(order.size, rules.baseIncrement);
    if (!(parseFloat(size) > 0) || parseFloat(size) < rules.baseMinSize) {
      throw new OrderNotSentError(`The size ${order.size} is below KuCoin's minimum for ${symbol}; nothing was sent.`);
    }

    const body: Record<string, string> = {
      clientOid: order.id,
      side: order.side,
      symbol,
      type: order.type,
      size,
    };
    if (order.type === 'limit') {
      body.price = roundToStep(order.price as number, rules.priceIncrement);
      body.timeInForce = 'GTC';
    }

    let orderId: string;
    try {
      const placed = (await this.signed('POST', '/api/v1/hf/orders', null, body)) as Record<string, unknown> | null;
      orderId = placed && placed.orderId !== undefined && placed.orderId !== null ? String(placed.orderId) : '';
      if (!orderId) throw new Error('KuCoin POST /api/v1/hf/orders -> accepted without an order id');
    } catch (err) {
      if (this.classifyError(err) === 'definitive') throw err;
      // Unconfirmed: it may exist. Look it up by our own id; only if found do we carry on.
      const found = await this.signed('GET', `/api/v1/hf/orders/client-order/${encodeURIComponent(order.id)}`, { symbol }, null).catch(() => null);
      const foundId = found && typeof found === 'object' ? (found as Record<string, unknown>).id : undefined;
      if (foundId === undefined || foundId === null || String(foundId) === '') throw err;
      orderId = String(foundId);
    }

    const state = await this.settle(symbol, orderId);
    const filled = state?.dealSize ?? 0;
    const avg = state && filled > 0 && state.dealFunds > 0 ? state.dealFunds / filled : order.type === 'limit' ? order.price : undefined;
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
        id: `kucoin_${orderId}`,
        orderId,
        exchange: 'kucoin',
        side: order.side,
        price: avg ?? 0,
        size: filled,
        fee: state.fee,
        feeAsset: state.feeCurrency || (order.side === 'buy' ? 'BASE' : 'QUOTE'),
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
      await this.signed('DELETE', `/api/v1/hf/orders/${encodeURIComponent(orderId)}`, { symbol }, null);
    } catch (err) {
      this.logger.warn(`Cancel failed for ${orderId}: ${(err as Error).message}`);
      return null;
    }
    const now = new Date().toISOString();
    return {
      id: orderId, exchange: 'kucoin', symbol: fromVenueSymbol(symbol), route: symbol, side: 'buy', type: 'limit', size: 0,
      status: 'cancelled', requestedSize: 0, filledSize: 0, fills: [], createdAt: now, updatedAt: now,
    };
  }

  async getOrder(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    const symbol = requestedSymbol === undefined ? this.defaultVenueSymbol() : toVenueSymbol(requestedSymbol);
    if (!symbol) return null;
    try {
      const o = await this.signed('GET', `/api/v1/hf/orders/${encodeURIComponent(orderId)}`, { symbol }, null);
      return o && typeof o === 'object' ? toDomain(o as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  /** KuCoin lists active orders per symbol; one failing symbol never hides the others. */
  async getOpenOrders(_exchange?: ExchangeType, symbols?: string[]): Promise<Order[]> {
    this.requireCreds();
    const out: Order[] = [];
    for (const plain of symbolsToQuery(symbols, `${appConfig.baseAsset}${appConfig.quoteAsset}`)) {
      const symbol = toVenueSymbol(plain);
      if (!symbol) continue;
      try {
        const data = await this.signed('GET', '/api/v1/hf/orders/active', { symbol }, null);
        out.push(...(Array.isArray(data) ? data : []).map((o) => toDomain(o as Record<string, unknown>)));
      } catch (err) {
        this.logger.warn(`getOpenOrders failed for ${symbol}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Live balances of the Spot HF account (the one the order API trades from). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    this.requireCreds();
    try {
      const data = await this.signed('GET', '/api/v1/accounts', { type: 'trade_hf' }, null);
      return (Array.isArray(data) ? (data as Array<Record<string, unknown>>) : [])
        .map((a) => ({ asset: String(a.currency ?? ''), free: num(a.available), locked: num(a.holds) }))
        .filter((b) => b.free > 0 || b.locked > 0);
    } catch (err) {
      this.logger.warn(`getAccountBalance failed: ${(err as Error).message}`);
      return [];
    }
  }

  // ----------------------------------------------------------- key check

  /** Read-only: never trades, never touches the configured credentials or the auth pause. */
  async validateKey(c: VenueCredentials): Promise<KeyPermissions> {
    let info: Record<string, unknown>;
    try {
      info = (await this.signedWith(c, 'GET', '/api/v1/user/api-key', null, null)) as Record<string, unknown>;
    } catch (err) {
      throw this.keyCheckError(err);
    }
    const permissions = String(info?.permission ?? '').split(',').map((p) => p.trim()).filter(Boolean);
    if (!permissions.includes('Spot')) {
      throw new KeyCheckError('cannot_trade', 'This API key cannot trade spot on KuCoin. Enable "Spot" on the key, then connect it again.');
    }
    if (permissions.includes('Transfer')) {
      throw new KeyCheckError('withdrawals_enabled', 'This API key has the Transfer permission, which can move funds out of the account. Remove it on the key in KuCoin, then connect it again.');
    }
    const notes: string[] = [];
    try {
      const opened = await this.signedWith(c, 'GET', '/api/v1/hf/accounts/opened', null, null);
      if (opened === false) {
        notes.push('Your KuCoin Spot HF account is not opened. Orders here trade from the Spot HF account, so open it and move funds into it before trading.');
      }
    } catch {
      /* best effort */
    }
    return {
      spotTrading: true,
      withdrawalsEnabled: false,
      withdrawalsUnknown: false,
      ipRestricted: String(info?.ipWhitelist ?? '').trim() !== '',
      ...(notes.length ? { notes } : {}),
    };
  }

  // ------------------------------------------------------------- internals

  private defaultVenueSymbol(): string {
    return `${appConfig.baseAsset}-${appConfig.quoteAsset}`;
  }

  private requireCreds(): VenueCredentials {
    if (!this.creds || !this.creds.passphrase) throw new OrderNotSentError('KuCoin is not connected; nothing was sent.');
    return this.creds;
  }

  private async signed(method: 'GET' | 'POST' | 'DELETE', path: string, query: Record<string, string> | null, body: object | null): Promise<unknown> {
    const creds = this.requireCreds();
    if (this.now() < this.authBlockedUntil) {
      throw new OrderNotSentError('KuCoin credentials were rejected; signed requests are paused. Reconnect your API keys in Settings.');
    }
    try {
      return await this.signedWith(creds, method, path, query, body);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      if (/HTTP (401|403)\b/.test(msg) || /"code":"40000[3-6]"/.test(msg)) {
        this.authBlockedUntil = this.now() + 60_000;
        this.logger.error('KuCoin rejected the credentials. Pausing signed requests for 60 s; reconnect your API keys in Settings.');
      }
      throw err;
    }
  }

  /** One call. KuCoin wraps answers as { code: "200000", data }: any other code is a refusal, reported as HTTP 400. */
  private async signedWith(
    c: VenueCredentials, method: string, path: string, query: Record<string, string> | null, body: object | null,
  ): Promise<unknown> {
    const qs = query ? `?${Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : '';
    const bodyText = body ? JSON.stringify(body) : '';
    const headers = { Accept: 'application/json', ...kucoinHeaders(c, method, path + qs, bodyText, this.now()) };
    const res = (await venueRequest(this.fetchFn, 'KuCoin', method, path, `${KUCOIN_BASE_URL}${path}${qs}`, headers, bodyText || undefined)) as
      | { code?: unknown; data?: unknown }
      | null;
    if (res && typeof res === 'object' && 'code' in res) {
      if (String(res.code) !== '200000') {
        throw new Error(`KuCoin ${method} ${path} -> HTTP 400: ${JSON.stringify(res).slice(0, 300)}`);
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
        if (typeof parsed.msg === 'string') detail = parsed.msg.slice(0, 200);
      } catch {
        /* keep the generic text */
      }
      return new KeyCheckError('key_rejected', `KuCoin rejected the key: ${detail}`);
    }
    return new KeyCheckError('exchange_unreachable', 'Could not reach KuCoin to verify the key. Try again shortly.');
  }

  /** Size and price rules for a symbol from KuCoin's public symbol list, cached. Unavailable means the order is not sent. */
  private async rulesFor(symbol: string): Promise<SymbolRules> {
    const hit = this.rules.get(symbol);
    if (hit) return hit;
    let raw: unknown;
    try {
      raw = await venueRequest(this.fetchFn, 'KuCoin', 'GET', `/api/v2/symbols/${symbol}`, `${KUCOIN_BASE_URL}/api/v2/symbols/${symbol}`, { Accept: 'application/json' });
    } catch {
      throw new OrderNotSentError(`Could not load KuCoin's trading rules for ${symbol}; nothing was sent.`);
    }
    const x = ((raw as { data?: Record<string, unknown> })?.data ?? null) as Record<string, unknown> | null;
    const baseIncrement = typeof x?.baseIncrement === 'string' ? x.baseIncrement : '';
    const priceIncrement = typeof x?.priceIncrement === 'string' ? x.priceIncrement : '';
    if (!x || !/^\d+(\.\d+)?$/.test(baseIncrement) || !/^\d+(\.\d+)?$/.test(priceIncrement) || parseFloat(baseIncrement) <= 0 || parseFloat(priceIncrement) <= 0) {
      throw new OrderNotSentError(`KuCoin's trading rules for ${symbol} are unavailable or unreadable; nothing was sent.`);
    }
    if (x.enableTrading === false) throw new OrderNotSentError(`KuCoin has trading switched off for ${symbol}; nothing was sent.`);
    const rules = { baseIncrement, priceIncrement, baseMinSize: num(x.baseMinSize) };
    this.rules.set(symbol, rules);
    return rules;
  }

  /** The order's real state, a few tries. Null when it cannot be read (the order still exists). */
  private async settle(symbol: string, orderId: string): Promise<OrderState | null> {
    for (let i = 0; i < SETTLE_TRIES; i++) {
      try {
        const o = await this.signed('GET', `/api/v1/hf/orders/${encodeURIComponent(orderId)}`, { symbol }, null);
        const state = parseState(o);
        if (state) return state;
      } catch {
        /* try again */
      }
      if (i < SETTLE_TRIES - 1) await this.sleep(SETTLE_WAIT_MS);
    }
    return null;
  }
}
