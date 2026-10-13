import { Logger } from '@nestjs/common';
import type { ExchangeType, ExecutionResult, Fill, Order } from '@arb-monitor/shared-types';
import { appConfig } from '../../../config';
import { venueRequest, type FetchLike } from '../http';
import { ceilToStep, floorToStep, roundToStep } from '../steps';
import { symbolsToQuery } from '../symbol-list';
import {
  classifyVenueError, KeyCheckError, OrderNotSentError,
  type ExchangeVenue, type KeyPermissions, type OutcomeClass, type VenueCredentials,
} from '../venue';
import { bitgetHeaders } from './bitget-signing';

/** Mainnet only: the base URL is a constant, never a setting or an input. */
export const BITGET_BASE_URL = 'https://api.bitget.com';

const SETTLE_TRIES = 3;
const SETTLE_WAIT_MS = 300;
/** How far above the best ask a market buy may fill (as an immediate-or-cancel limit order), in basis points. */
const BUY_CAP_BPS = 100;

/**
 * Codes that mean the key itself was refused (checked live: a bad key answers HTTP 400 with 40006 "Invalid ACCESS_KEY" or
 * 40037 "Apikey does not exist"). The others are Bitget's documented authentication and permission codes.
 */
const AUTH_CODES = new Set(['40001', '40002', '40003', '40006', '40009', '40012', '40013', '40014', '40037']);
/** "Unknown error" and "request timed out": the order may or may not have reached the engine, so they are NOT definitive. Any 5xxxx code is treated the same way. */
const AMBIGUOUS_CODES = new Set(['40010', '45001']);
const isAmbiguous = (code: string): boolean => AMBIGUOUS_CODES.has(code) || /^5\d{4}$/.test(code);

interface SymbolRules {
  qtyStep: string;
  tickSize: string;
  /** Smallest size in the coin (0 when Bitget lists none). */
  minBase: number;
  /** Smallest order value in USDT. */
  minUsdt: number;
}

const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? parseFloat(v) : NaN;
  return Number.isFinite(n) ? n : 0;
};

/** Bitget's own symbol form is the app's (BTCUSDT); only USDT-quoted symbols are supported. */
const toVenueSymbol = (symbol: string): string | null => (/^[A-Z0-9]{2,15}USDT$/.test(symbol) ? symbol : null);

/** "2" decimals becomes the step "0.01"; "0" becomes "1". Null when it is not a small whole number. */
function stepFromPrecision(p: unknown): string | null {
  const s = typeof p === 'string' ? p : typeof p === 'number' ? String(p) : '';
  if (!/^\d{1,2}$/.test(s)) return null;
  const n = Number(s);
  return n === 0 ? '1' : `0.${'0'.repeat(n - 1)}1`;
}

/** Bitget accepts a client order id of letters, digits and a few symbols up to 32 long; ours loses its underscores. */
const clientOidFor = (id: string): string => id.replace(/[^A-Za-z0-9]/g, '').slice(0, 32);

interface OrderState {
  status: string;
  filled: number;
  avgPrice: number;
  fee: number;
  feeCoin: string;
}

/**
 * The fee Bitget charged, from `feeDetail` (a JSON text). The layout is the one in Bitget's example answer
 * (`{"newFees":{"t":-0.112,...}}`, negative for a fee paid) and is unverified against a live order: a fee that cannot be
 * read is reported as 0, which only matters for display (profit is computed from the configured taker fee).
 */
function feeOf(row: Record<string, unknown>): number {
  if (typeof row.feeDetail !== 'string' || row.feeDetail === '') return 0;
  try {
    const parsed = JSON.parse(row.feeDetail) as { newFees?: { t?: unknown } };
    return Math.abs(num(parsed?.newFees?.t));
  } catch {
    return 0;
  }
}

function parseState(o: unknown, side: 'buy' | 'sell'): OrderState | null {
  if (!o || typeof o !== 'object') return null;
  const x = o as Record<string, unknown>;
  if (typeof x.status !== 'string') return null;
  const symbol = typeof x.symbol === 'string' ? x.symbol.toUpperCase() : '';
  const base = typeof x.baseCoin === 'string' && x.baseCoin !== '' ? x.baseCoin : symbol.replace(/USDT$/, '');
  const quote = typeof x.quoteCoin === 'string' && x.quoteCoin !== '' ? x.quoteCoin : 'USDT';
  return {
    status: x.status,
    filled: num(x.baseVolume),
    avgPrice: num(x.priceAvg),
    fee: feeOf(x),
    // The fee is taken from what is received: the coin on a buy, USDT on a sell.
    feeCoin: side === 'buy' ? base : quote,
  };
}

function statusOf(s: OrderState): Order['status'] {
  switch (s.status) {
    case 'filled':
      return 'filled';
    case 'partially_filled':
      return 'partially_filled';
    case 'cancelled':
    case 'canceled':
      return s.filled > 0 ? 'partially_filled' : 'cancelled';
    default:
      // live, new, init: still working (or not started)
      return s.filled > 0 ? 'partially_filled' : 'submitted';
  }
}

const isWorking = (s: OrderState): boolean => s.filled === 0 && ['live', 'new', 'init'].includes(s.status);

function toDomain(o: Record<string, unknown>, listing: boolean): Order {
  const side: 'buy' | 'sell' = o.side === 'sell' ? 'sell' : 'buy';
  const state = parseState(o, side);
  const size = num(o.size);
  // In the open-orders list `priceAvg` is the order's own price; in an order lookup `price` is (and `priceAvg` is the fill).
  const px = listing ? num(o.priceAvg) : num(o.price);
  const created = num(o.cTime) || Date.now();
  const updated = num(o.uTime) || created;
  const symbol = typeof o.symbol === 'string' ? o.symbol.toUpperCase() : '';
  return {
    id: o.orderId === undefined ? '' : String(o.orderId),
    exchange: 'bitget',
    side,
    type: o.orderType === 'market' ? 'market' : 'limit',
    size,
    price: px > 0 ? px : undefined,
    status: state ? statusOf(state) : 'submitted',
    requestedSize: size,
    filledSize: state?.filled ?? 0,
    avgFillPrice: !listing && state && state.filled > 0 && state.avgPrice > 0 ? state.avgPrice : undefined,
    createdAt: new Date(created).toISOString(),
    updatedAt: new Date(updated).toISOString(),
    fills: [],
    route: symbol,
    symbol: symbol || undefined,
  };
}

/**
 * Live spot trading on Bitget (REST v2, classic account), mainnet only. Credentials (including the passphrase) come from
 * the encrypted store via CredentialsService.
 *
 * Bitget sizes a MARKET BUY in USDT, not in coins, which would break the app's one rule (every order is sized in the
 * coin, so the two legs of a pair match). A market buy is therefore sent as an immediate-or-cancel LIMIT order for the
 * exact coin size at a price capped 1% above the best ask: it fills like a market order at the book's prices and can never
 * run away. A market sell is a real market order (its size is in coins). Both are reported back as market orders.
 */
export class BitgetVenue implements ExchangeVenue {
  readonly id: ExchangeType = 'bitget';
  readonly label = 'Bitget';
  private readonly logger = new Logger('BitgetVenue');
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
    if (!Number.isFinite(order.size) || order.size <= 0) throw new OrderNotSentError('Invalid order size; nothing was sent to Bitget.');
    if (order.type === 'limit' && !(Number.isFinite(order.price) && (order.price ?? 0) > 0)) {
      throw new OrderNotSentError('Limit orders need a positive price; nothing was sent to Bitget.');
    }
    const symbol = toVenueSymbol(order.symbol ?? '');
    if (!symbol) throw new OrderNotSentError('Bitget orders support USDT-quoted symbols such as BTCUSDT; nothing was sent.');

    const rules = await this.rulesFor(symbol);
    const size = floorToStep(order.size, rules.qtyStep);
    if (!(parseFloat(size) > 0) || parseFloat(size) < rules.minBase) {
      throw new OrderNotSentError(`The size ${order.size} is below Bitget's minimum for ${symbol}; nothing was sent.`);
    }

    const clientOid = clientOidFor(order.id);
    const body: Record<string, string> = { symbol, side: order.side, orderType: 'market', force: 'gtc', size };
    let referencePrice: number;
    if (order.type === 'limit') {
      body.orderType = 'limit';
      body.price = roundToStep(order.price as number, rules.tickSize);
      referencePrice = parseFloat(body.price);
    } else if (order.side === 'sell') {
      referencePrice = (await this.bestPrices(symbol)).bid;
    } else {
      const ask = (await this.bestPrices(symbol)).ask;
      body.orderType = 'limit';
      body.force = 'ioc';
      body.price = ceilToStep(ask * (1 + BUY_CAP_BPS / 10_000), rules.tickSize);
      referencePrice = ask;
    }
    if (parseFloat(size) * referencePrice < rules.minUsdt) {
      throw new OrderNotSentError(`The order is worth less than Bitget's minimum of ${rules.minUsdt} USDT for ${symbol}; nothing was sent.`);
    }
    body.clientOid = clientOid;

    let orderId: string;
    try {
      const data = (await this.signed('POST', '/api/v2/spot/trade/place-order', null, body)) as { orderId?: unknown } | null;
      orderId = data && data.orderId !== undefined && data.orderId !== null ? String(data.orderId) : '';
      if (!orderId) throw new Error('Bitget POST /api/v2/spot/trade/place-order -> accepted without an order id');
    } catch (err) {
      if (this.classifyError(err) === 'definitive') throw err;
      // Unconfirmed: it may exist. Look it up by our own id; only if found do we carry on.
      const found = await this.signed('GET', '/api/v2/spot/trade/orderInfo', { clientOid }, null).catch(() => null);
      const row = Array.isArray(found) ? (found[0] as Record<string, unknown> | undefined) : undefined;
      if (!row || row.orderId === undefined || row.orderId === null || String(row.orderId) === '') throw err;
      orderId = String(row.orderId);
    }

    // A market order is final within moments; a limit order is expected to rest.
    const state = await this.settle(orderId, order.side, order.type === 'market');
    const filled = state?.filled ?? 0;
    const avg = state && filled > 0 && state.avgPrice > 0 ? state.avgPrice : order.type === 'limit' ? order.price : undefined;
    const updated: Order = {
      ...order,
      symbol: order.symbol,
      route: symbol,
      status: state ? statusOf(state) : 'submitted',
      filledSize: filled,
      avgFillPrice: filled > 0 ? avg : undefined,
      exchangeOrderId: orderId,
      updatedAt: new Date().toISOString(),
    };

    let fill: Fill | undefined;
    if (filled > 0 && state) {
      fill = {
        id: `bitget_${orderId}`,
        orderId,
        exchange: 'bitget',
        side: order.side,
        price: avg ?? 0,
        size: filled,
        fee: state.fee,
        feeAsset: state.feeCoin,
        timestamp: new Date().toISOString(),
      };
      updated.fills = [fill];
    }
    return { order: updated, fill };
  }

  async cancel(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    const symbol = requestedSymbol === undefined ? this.defaultSymbol() : toVenueSymbol(requestedSymbol);
    if (!symbol) return null;
    try {
      await this.signed('POST', '/api/v2/spot/trade/cancel-order', null, { symbol, orderId });
    } catch (err) {
      this.logger.warn(`Cancel failed for ${orderId}: ${(err as Error).message}`);
      return null;
    }
    const now = new Date().toISOString();
    return {
      id: orderId, exchange: 'bitget', symbol, route: symbol, side: 'buy', type: 'limit', size: 0,
      status: 'cancelled', requestedSize: 0, filledSize: 0, fills: [], createdAt: now, updatedAt: now,
    };
  }

  async getOrder(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.requireCreds();
    const symbol = requestedSymbol === undefined ? this.defaultSymbol() : toVenueSymbol(requestedSymbol);
    if (!symbol) return null;
    try {
      const data = await this.signed('GET', '/api/v2/spot/trade/orderInfo', { orderId }, null);
      const row = Array.isArray(data) ? data[0] : undefined;
      return row && typeof row === 'object' ? toDomain(row as Record<string, unknown>, false) : null;
    } catch {
      return null;
    }
  }

  /** One request per symbol; one failing symbol never hides the others. */
  async getOpenOrders(_exchange?: ExchangeType, symbols?: string[]): Promise<Order[]> {
    this.requireCreds();
    const out: Order[] = [];
    for (const plain of symbolsToQuery(symbols, this.defaultSymbol())) {
      const symbol = toVenueSymbol(plain);
      if (!symbol) continue;
      try {
        const data = await this.signed('GET', '/api/v2/spot/trade/unfilled-orders', { limit: '100', symbol }, null);
        out.push(...(Array.isArray(data) ? data : []).map((o) => toDomain(o as Record<string, unknown>, true)));
      } catch (err) {
        this.logger.warn(`getOpenOrders failed for ${symbol}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Live balances (the wallet view): `available` is free, `frozen` and `locked` are not. */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    this.requireCreds();
    try {
      const data = await this.signed('GET', '/api/v2/spot/account/assets', { assetType: 'hold_only' }, null);
      return (Array.isArray(data) ? data : [])
        .map((d) => {
          const r = d as Record<string, unknown>;
          return { asset: String(r.coin ?? '').toUpperCase(), free: num(r.available), locked: num(r.frozen) + num(r.locked) };
        })
        .filter((b) => b.asset !== '' && (b.free > 0 || b.locked > 0));
    } catch (err) {
      this.logger.warn(`getAccountBalance failed: ${(err as Error).message}`);
      return [];
    }
  }

  // ----------------------------------------------------------- key check

  /**
   * Read-only: never trades, never touches the configured credentials or the auth pause. Bitget shows the key's IP
   * allowlist but only cryptic permission codes ("cpor", "coor"), so withdrawal permission is reported as unknown.
   */
  async validateKey(c: VenueCredentials): Promise<KeyPermissions> {
    let info: Record<string, unknown> | null;
    try {
      info = (await this.signedWith(c, 'GET', '/api/v2/spot/account/info', null, null)) as Record<string, unknown> | null;
    } catch (err) {
      throw this.keyCheckError(err);
    }
    return {
      spotTrading: true,
      withdrawalsEnabled: false,
      withdrawalsUnknown: true,
      ipRestricted: String(info?.ips ?? '').trim() !== '',
    };
  }

  // ------------------------------------------------------------- internals

  private defaultSymbol(): string {
    return `${appConfig.baseAsset}${appConfig.quoteAsset}`;
  }

  private requireCreds(): VenueCredentials {
    if (!this.creds || !this.creds.passphrase) throw new OrderNotSentError('Bitget is not connected; nothing was sent.');
    return this.creds;
  }

  private async signed(method: 'GET' | 'POST', path: string, query: Record<string, string> | null, body: object | null): Promise<unknown> {
    const creds = this.requireCreds();
    if (this.now() < this.authBlockedUntil) {
      throw new OrderNotSentError('Bitget credentials were rejected; signed requests are paused. Reconnect your API keys in Settings.');
    }
    try {
      return await this.signedWith(creds, method, path, query, body);
    } catch (err) {
      const msg = String((err as Error)?.message ?? err);
      const code = msg.match(/"code":"(\d+)"/)?.[1];
      if (/HTTP (401|403)\b/.test(msg) || (code !== undefined && AUTH_CODES.has(code))) {
        this.authBlockedUntil = this.now() + 60_000;
        this.logger.error('Bitget rejected the credentials. Pausing signed requests for 60 s; reconnect your API keys in Settings.');
      }
      throw err;
    }
  }

  /**
   * One call. Bitget wraps answers as { code: "00000", msg, data }; a refusal normally arrives as HTTP 400 with the code,
   * and one that arrives inside an HTTP 200 is reported the same way (HTTP 400), except the codes in isAmbiguous, which
   * are reported without an HTTP 4xx so they stay unconfirmed.
   */
  private async signedWith(
    c: VenueCredentials, method: string, path: string, query: Record<string, string> | null, body: object | null,
  ): Promise<unknown> {
    const qs = query ? `?${Object.entries(query).map(([k, v]) => `${k}=${encodeURIComponent(v)}`).join('&')}` : '';
    const bodyText = body ? JSON.stringify(body) : '';
    const headers = { Accept: 'application/json', ...bitgetHeaders(c, method, path + qs, bodyText, this.now()) };
    const res = (await venueRequest(this.fetchFn, 'Bitget', method, path, `${BITGET_BASE_URL}${path}${qs}`, headers, bodyText || undefined)) as
      | { code?: unknown; data?: unknown }
      | null;
    if (res && typeof res === 'object' && 'code' in res) {
      const code = String(res.code);
      if (code !== '00000') {
        if (isAmbiguous(code)) throw new Error(`Bitget ${method} ${path} -> service error ${code}: ${JSON.stringify(res).slice(0, 300)}`);
        throw new Error(`Bitget ${method} ${path} -> HTTP 400: ${JSON.stringify(res).slice(0, 300)}`);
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
      return new KeyCheckError('key_rejected', `Bitget rejected the key: ${detail}`);
    }
    return new KeyCheckError('exchange_unreachable', 'Could not reach Bitget to verify the key. Try again shortly.');
  }

  /** Public best bid and ask for one symbol; unreadable means the order is not sent (there is nothing to price or cap it with). */
  private async bestPrices(symbol: string): Promise<{ bid: number; ask: number }> {
    let raw: unknown;
    try {
      const path = '/api/v2/spot/market/tickers';
      raw = await venueRequest(this.fetchFn, 'Bitget', 'GET', path, `${BITGET_BASE_URL}${path}?symbol=${encodeURIComponent(symbol)}`, { Accept: 'application/json' });
    } catch {
      throw new OrderNotSentError(`Could not read Bitget's price for ${symbol}; nothing was sent.`);
    }
    const row = (Array.isArray((raw as { data?: unknown })?.data) ? (raw as { data: Array<Record<string, unknown>> }).data[0] : undefined) ?? null;
    const bid = num(row?.bidPr);
    const ask = num(row?.askPr);
    if (!(bid > 0) || !(ask > 0)) throw new OrderNotSentError(`Bitget has no usable price for ${symbol} right now; nothing was sent.`);
    return { bid, ask };
  }

  /** Size and price rules for a symbol from Bitget's public symbols list, cached. Unavailable means the order is not sent. */
  private async rulesFor(symbol: string): Promise<SymbolRules> {
    const hit = this.rules.get(symbol);
    if (hit) return hit;
    let raw: unknown;
    try {
      const path = '/api/v2/spot/public/symbols';
      raw = await venueRequest(this.fetchFn, 'Bitget', 'GET', path, `${BITGET_BASE_URL}${path}?symbol=${encodeURIComponent(symbol)}`, { Accept: 'application/json' });
    } catch {
      throw new OrderNotSentError(`Could not load Bitget's trading rules for ${symbol}; nothing was sent.`);
    }
    const x = (Array.isArray((raw as { data?: unknown })?.data) ? (raw as { data: Array<Record<string, unknown>> }).data[0] : undefined) ?? null;
    const qtyStep = stepFromPrecision(x?.quantityPrecision);
    const tickSize = stepFromPrecision(x?.pricePrecision);
    if (!x || qtyStep === null || tickSize === null) {
      throw new OrderNotSentError(`Bitget's trading rules for ${symbol} are unavailable or unreadable; nothing was sent.`);
    }
    if (x.status !== 'online') throw new OrderNotSentError(`Bitget has ${symbol} trading switched off (${String(x.status)}); nothing was sent.`);
    const rules = { qtyStep, tickSize, minBase: num(x.minTradeAmount), minUsdt: num(x.minTradeUSDT) };
    this.rules.set(symbol, rules);
    return rules;
  }

  /**
   * The order's real state, a few tries. A market (or immediate-or-cancel) order is final within moments, so for those
   * the tries also cover a state that is still "live" with nothing filled. Null when it cannot be read (the order exists).
   */
  private async settle(orderId: string, side: 'buy' | 'sell', expectFinal: boolean): Promise<OrderState | null> {
    let last: OrderState | null = null;
    for (let i = 0; i < SETTLE_TRIES; i++) {
      try {
        const data = await this.signed('GET', '/api/v2/spot/trade/orderInfo', { orderId }, null);
        const state = parseState(Array.isArray(data) ? data[0] : null, side);
        if (state) {
          last = state;
          if (!expectFinal || !isWorking(state)) return state;
        }
      } catch {
        /* try again */
      }
      if (i < SETTLE_TRIES - 1) await this.sleep(SETTLE_WAIT_MS);
    }
    return last;
  }
}
