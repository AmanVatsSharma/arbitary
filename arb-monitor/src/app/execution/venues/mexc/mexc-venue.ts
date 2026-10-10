import { Logger } from '@nestjs/common';
import type { ExchangeType, ExecutionResult, Fill, Order } from '@arb-monitor/shared-types';
import { appConfig } from '../../../config';
import { venueRequest, type FetchLike } from '../http';
import {
  classifyVenueError, KeyCheckError, OrderNotSentError,
  type ExchangeVenue, type KeyPermissions, type OutcomeClass, type VenueCredentials,
} from '../venue';
import { isPlainSymbol, symbolsToQuery } from '../symbol-list';
import { buildMexcSignedQuery } from './mexc-signing';

/** Mainnet only: the base URL is a constant, never a setting or an input. */
export const MEXC_BASE_URL = 'https://api.mexc.com';

const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;
const SETTLE_TRIES = 3;
const SETTLE_WAIT_MS = 300;

interface SymbolRules {
  qtyDecimals: number;
  priceDecimals: number;
  orderTypes: string[];
}

/** Floor to a number of decimals (never round up past the balance); the epsilon absorbs binary float noise. */
const floorTo = (x: number, d: number): number => Math.floor(x * 10 ** d + 1e-7) / 10 ** d;
const roundTo = (x: number, d: number): number => Math.round(x * 10 ** d) / 10 ** d;
const fmt = (x: number, d: number): string => {
  const s = x.toFixed(d);
  return s.includes('.') ? s.replace(/\.?0+$/, '') : s;
};
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};
const decimalsOf = (step: unknown): number | null => {
  if (typeof step !== 'string' && typeof step !== 'number') return null;
  const s = String(step);
  if (!/^\d+(\.\d+)?$/.test(s)) return null;
  return (s.split('.')[1] ?? '').replace(/0+$/, '').length;
};

/** Whether the API key info shows a withdrawal permission: on, explicitly off, or not mentioned. */
function scanWithdrawal(node: unknown): { on: boolean; off: boolean } {
  const out = { on: false, off: false };
  const walk = (v: unknown, key: string) => {
    if (Array.isArray(v)) return v.forEach((x) => walk(x, key));
    if (typeof v === 'string') {
      if (/withdraw/i.test(v) && /perm|scope|right|auth/i.test(key)) out.on = true;
      return;
    }
    if (v && typeof v === 'object') {
      for (const [k, x] of Object.entries(v as Record<string, unknown>)) {
        if (/withdraw/i.test(k) && (typeof x === 'boolean' || typeof x === 'string' || typeof x === 'number')) {
          if (x === true || x === 'true' || x === 1 || x === '1') out.on = true;
          else if (x === false || x === 'false' || x === 0 || x === '0') out.off = true;
        }
        walk(x, k);
      }
    }
  };
  walk(node, '');
  return out;
}

interface OrderState {
  status: string;
  executed: number;
  quote: number;
}

function parseState(o: Record<string, unknown>): OrderState | null {
  if (typeof o !== 'object' || o === null) return null;
  const status = typeof o.status === 'string' ? o.status : '';
  if (!status && o.executedQty === undefined) return null;
  return { status, executed: num(o.executedQty), quote: num(o.cummulativeQuoteQty) };
}

function mapStatus(status: string, executed: number): Order['status'] {
  switch (status) {
    case 'FILLED':
      return 'filled';
    case 'PARTIALLY_FILLED':
      return 'partially_filled';
    case 'CANCELED':
    case 'PARTIALLY_CANCELED':
      return executed > 0 ? 'partially_filled' : 'cancelled';
    case 'REJECTED':
    case 'EXPIRED':
      return executed > 0 ? 'partially_filled' : 'failed';
    default:
      return executed > 0 ? 'partially_filled' : 'submitted';
  }
}

function toDomain(o: Record<string, unknown>): Order {
  const executed = num(o.executedQty);
  const orig = num(o.origQty);
  const t = num(o.time) || Date.now();
  const u = num(o.updateTime) || t;
  const side = String(o.side ?? '').toUpperCase() === 'SELL' ? 'sell' : 'buy';
  const type = String(o.type ?? '').toUpperCase() === 'MARKET' ? 'market' : 'limit';
  const price = num(o.price);
  return {
    id: o.orderId === undefined ? '' : String(o.orderId),
    exchange: 'mexc',
    side,
    type,
    size: orig,
    price: price > 0 ? price : undefined,
    status: mapStatus(typeof o.status === 'string' ? o.status : 'NEW', executed),
    requestedSize: orig,
    filledSize: executed,
    avgFillPrice: executed > 0 && num(o.cummulativeQuoteQty) > 0 ? num(o.cummulativeQuoteQty) / executed : undefined,
    createdAt: new Date(t).toISOString(),
    updatedAt: new Date(u).toISOString(),
    fills: [],
    route: typeof o.symbol === 'string' ? o.symbol : '',
    symbol: typeof o.symbol === 'string' ? o.symbol : undefined,
  };
}

/**
 * Live spot trading on MEXC (REST v3, HMAC-SHA256 signed), mainnet only. Credentials come from the encrypted
 * store via CredentialsService. MEXC's order response carries little more than an id, so after placing, the
 * adapter asks the exchange for the order's real state.
 */
export class MexcVenue implements ExchangeVenue {
  readonly id: ExchangeType = 'mexc';
  readonly label = 'MEXC';
  private readonly logger = new Logger('MexcVenue');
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

  get isConfigured(): boolean {
    return this.creds !== null;
  }

  configureCredentials(c: VenueCredentials): void {
    this.creds = { apiKey: c.apiKey.trim(), apiSecret: c.apiSecret.trim() };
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
    if (!Number.isFinite(order.size) || order.size <= 0) throw new OrderNotSentError('Invalid order size; nothing was sent to MEXC.');
    if (order.type === 'limit' && !(Number.isFinite(order.price) && (order.price ?? 0) > 0)) {
      throw new OrderNotSentError('Limit orders need a positive price; nothing was sent to MEXC.');
    }
    const symbol = order.symbol ?? '';
    if (!SYMBOL_RE.test(symbol)) throw new OrderNotSentError(`"${symbol}" is not a valid symbol; nothing was sent to MEXC.`);

    const rules = await this.rulesFor(symbol);
    const type = order.type === 'market' ? 'MARKET' : 'LIMIT';
    if (!rules.orderTypes.includes(type)) {
      throw new OrderNotSentError(`MEXC does not offer ${type} orders for ${symbol}; nothing was sent.`);
    }
    const qty = floorTo(order.size, rules.qtyDecimals);
    if (!(qty > 0)) {
      throw new OrderNotSentError(`The size ${order.size} is below MEXC's smallest step for ${symbol}; nothing was sent.`);
    }

    const params: Record<string, string> = {
      symbol,
      side: order.side === 'buy' ? 'BUY' : 'SELL',
      type,
      quantity: fmt(qty, rules.qtyDecimals),
      newClientOrderId: order.id,
    };
    if (type === 'LIMIT') params.price = fmt(roundTo(order.price as number, rules.priceDecimals), rules.priceDecimals);

    let placed: Record<string, unknown>;
    try {
      placed = (await this.signed('POST', '/api/v3/order', params)) as Record<string, unknown>;
    } catch (err) {
      if (this.classifyError(err) === 'definitive') throw err;
      // Unconfirmed: it may exist. Look it up by our own id; only if found do we carry on.
      const found = await this.signed('GET', '/api/v3/order', { symbol, origClientOrderId: order.id }).catch(() => null);
      if (!found || typeof found !== 'object' || (found as Record<string, unknown>).orderId === undefined) throw err;
      placed = found as Record<string, unknown>;
    }

    const exchangeOrderId = placed.orderId === undefined || placed.orderId === null ? '' : String(placed.orderId);
    if (!exchangeOrderId) throw new Error('MEXC POST /api/v3/order -> accepted without an order id');

    const state = await this.settle(symbol, exchangeOrderId);
    const filledQty = state?.executed ?? 0;
    const avg = filledQty > 0 && state && state.quote > 0 ? state.quote / filledQty : order.type === 'limit' ? order.price : undefined;
    const updated: Order = {
      ...order,
      symbol,
      route: symbol,
      status: state ? mapStatus(state.status, filledQty) : 'submitted',
      filledSize: filledQty,
      avgFillPrice: filledQty > 0 ? avg : undefined,
      updatedAt: new Date().toISOString(),
    };

    let fill: Fill | undefined;
    if (filledQty > 0) {
      fill = {
        id: `mexc_${exchangeOrderId}`,
        orderId: exchangeOrderId,
        exchange: 'mexc',
        side: order.side,
        price: avg ?? 0,
        size: filledQty,
        fee: 0,
        feeAsset: order.side === 'buy' ? 'BASE' : 'QUOTE',
        timestamp: new Date().toISOString(),
      };
      const fee = await this.feeFor(symbol, exchangeOrderId);
      if (fee) fill = { ...fill, fee: fee.amount, feeAsset: fee.asset };
      updated.fills = [fill];
    }
    return { order: updated, fill };
  }

  async cancel(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    if (requestedSymbol !== undefined && !isPlainSymbol(requestedSymbol)) return null;
    const symbol = requestedSymbol ?? this.defaultSymbol();
    try {
      await this.signed('DELETE', '/api/v3/order', { symbol, orderId });
    } catch (err) {
      this.logger.warn(`Cancel failed for ${orderId}: ${(err as Error).message}`);
      return null;
    }
    const now = new Date().toISOString();
    return {
      id: orderId, exchange: 'mexc', symbol, route: symbol, side: 'buy', type: 'limit', size: 0, status: 'cancelled',
      requestedSize: 0, filledSize: 0, fills: [], createdAt: now, updatedAt: now,
    };
  }

  async getOrder(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    if (requestedSymbol !== undefined && !isPlainSymbol(requestedSymbol)) return null;
    try {
      const o = (await this.signed('GET', '/api/v3/order', { symbol: requestedSymbol ?? this.defaultSymbol(), orderId })) as Record<string, unknown>;
      return toDomain(o);
    } catch {
      return null;
    }
  }

  /** MEXC lists open orders per symbol; one failing symbol never hides the others. */
  async getOpenOrders(_exchange?: ExchangeType, symbols?: string[]): Promise<Order[]> {
    this.requireCreds();
    const out: Order[] = [];
    for (const symbol of symbolsToQuery(symbols, this.defaultSymbol())) {
      try {
        const data = await this.signed('GET', '/api/v3/openOrders', { symbol });
        out.push(...(Array.isArray(data) ? data : []).map((o) => toDomain(o as Record<string, unknown>)));
      } catch (err) {
        this.logger.warn(`getOpenOrders failed for ${symbol}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Live balances (the wallet view). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    this.requireCreds();
    try {
      const data = (await this.signed('GET', '/api/v3/account', {})) as { balances?: Array<Record<string, unknown>> };
      return (data.balances ?? [])
        .map((b) => ({ asset: String(b.asset ?? ''), free: num(b.free), locked: num(b.locked) }))
        .filter((b) => b.free > 0 || b.locked > 0);
    } catch (err) {
      this.logger.warn(`getAccountBalance failed: ${(err as Error).message}`);
      return [];
    }
  }

  // ----------------------------------------------------------- key check

  /** Read-only: never trades, never touches the configured credentials or the auth pause. */
  async validateKey(c: VenueCredentials): Promise<KeyPermissions> {
    let account: Record<string, unknown>;
    try {
      account = (await this.signedWith(c, 'GET', '/api/v3/account', {})) as Record<string, unknown>;
    } catch (err) {
      throw this.keyCheckError(err);
    }
    const permissions = Array.isArray(account.permissions) ? account.permissions : null;
    const canTrade = account.canTrade !== false && (permissions === null || permissions.includes('SPOT'));
    if (!canTrade) {
      throw new KeyCheckError('cannot_trade', 'This API key cannot trade spot on MEXC. Enable spot trading on the key, then connect it again.');
    }

    // Best effort: the shape of this answer is not verified, so only an unambiguous signal rejects the key.
    let info: unknown = null;
    try {
      info = await this.signedWith(c, 'POST', '/api/v3/apiKeyInfo', {});
    } catch {
      info = null;
    }
    const w = scanWithdrawal(info);
    if (w.on) {
      throw new KeyCheckError('withdrawals_enabled', 'This API key can withdraw funds. Remove the withdrawal permission on the key in MEXC, then connect it again.');
    }
    return { spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: !w.off, ipRestricted: false };
  }

  // ------------------------------------------------------------- internals

  private defaultSymbol(): string {
    return `${appConfig.baseAsset}${appConfig.quoteAsset}`;
  }

  private requireCreds(): VenueCredentials {
    if (!this.creds) throw new OrderNotSentError('MEXC is not connected; nothing was sent.');
    return this.creds;
  }

  private async signed(method: 'GET' | 'POST' | 'DELETE', path: string, params: Record<string, string>): Promise<unknown> {
    const creds = this.requireCreds();
    if (this.now() < this.authBlockedUntil) {
      throw new OrderNotSentError('MEXC credentials were rejected; signed requests are paused. Reconnect your API keys in Settings.');
    }
    try {
      return await this.signedWith(creds, method, path, params);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      if (/HTTP (401|403)\b/.test(msg) || msg.includes('"code":10072')) {
        this.authBlockedUntil = this.now() + 60_000;
        this.logger.error('MEXC rejected the credentials. Pausing signed requests for 60 s; reconnect your API keys in Settings.');
      }
      throw err;
    }
  }

  private signedWith(c: VenueCredentials, method: string, path: string, params: Record<string, string>): Promise<unknown> {
    const query = buildMexcSignedQuery(c.apiSecret, params, this.now());
    return venueRequest(this.fetchFn, 'MEXC', method, path, `${MEXC_BASE_URL}${path}?${query}`, {
      'X-MEXC-APIKEY': c.apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/json',
    });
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
      return new KeyCheckError('key_rejected', `MEXC rejected the key: ${detail}`);
    }
    return new KeyCheckError('exchange_unreachable', 'Could not reach MEXC to verify the key. Try again shortly.');
  }

  /** Price and size rules for a symbol from MEXC's public exchangeInfo, cached. Unavailable means the order is not sent. */
  private async rulesFor(symbol: string): Promise<SymbolRules> {
    const hit = this.rules.get(symbol);
    if (hit) return hit;
    let info: unknown;
    try {
      info = await venueRequest(
        this.fetchFn, 'MEXC', 'GET', '/api/v3/exchangeInfo', `${MEXC_BASE_URL}/api/v3/exchangeInfo?symbol=${symbol}`,
        { Accept: 'application/json' },
      );
    } catch {
      throw new OrderNotSentError(`Could not load MEXC's trading rules for ${symbol}; nothing was sent.`);
    }
    const x = (info as { symbols?: Array<Record<string, unknown>> }).symbols?.[0];
    const qtyDecimals = decimalsOf(x?.baseSizePrecision) ?? (typeof x?.baseAssetPrecision === 'number' ? x.baseAssetPrecision : null);
    const priceDecimals = typeof x?.quotePrecision === 'number' ? x.quotePrecision : null;
    if (!x || qtyDecimals === null || priceDecimals === null || qtyDecimals > 12 || priceDecimals > 12) {
      throw new OrderNotSentError(`MEXC's trading rules for ${symbol} are unavailable or unreadable; nothing was sent.`);
    }
    const orderTypes = Array.isArray(x.orderTypes) ? x.orderTypes.map(String) : [];
    const rules = { qtyDecimals, priceDecimals, orderTypes };
    this.rules.set(symbol, rules);
    return rules;
  }

  /** The order's real state, a few tries. Null when it cannot be read (the order still exists). */
  private async settle(symbol: string, orderId: string): Promise<OrderState | null> {
    for (let i = 0; i < SETTLE_TRIES; i++) {
      try {
        const o = (await this.signed('GET', '/api/v3/order', { symbol, orderId })) as Record<string, unknown>;
        const state = parseState(o);
        if (state) return state;
      } catch {
        /* try again */
      }
      if (i < SETTLE_TRIES - 1) await this.sleep(SETTLE_WAIT_MS);
    }
    return null;
  }

  private async feeFor(symbol: string, orderId: string): Promise<{ amount: number; asset: string } | null> {
    try {
      const trades = (await this.signed('GET', '/api/v3/myTrades', { symbol, orderId })) as unknown;
      const list = Array.isArray(trades) ? (trades as Array<Record<string, unknown>>) : [];
      if (list.length === 0) return null;
      return { amount: list.reduce((s, t) => s + num(t.commission), 0), asset: String(list[0].commissionAsset ?? '') };
    } catch {
      return null;
    }
  }
}
