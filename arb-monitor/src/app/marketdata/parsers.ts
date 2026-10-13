import type { ChartCandle, DepthLevel, PublicTrade } from '@arb-monitor/shared-types';

/*
 * Pure parsers: an exchange's public response in, normalised rows out. They never throw and never repair a row: a row
 * that is not a sane number (zero price, high below low, text where a number belongs) is dropped, so a changed or error
 * response yields nothing and the caller says so, instead of drawing a made-up bar.
 *
 * Provenance: Binance, MEXC and KuCoin shapes were captured live on 2026-10-10 (see __fixtures__/README.md). OKX's come
 * from its documented shapes only (okx.com was unreachable from the dev machine), so treat them as unverified. Bitget's
 * were captured live on 2026-10-13.
 */

type Row = unknown[];

function num(v: unknown): number | null {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'string' && v.trim() !== '') {
    const n = Number(v);
    return Number.isFinite(n) ? n : null;
  }
  return null;
}

const asRows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((r): r is Row => Array.isArray(r)) : []);
const asObjects = (v: unknown): Array<Record<string, unknown>> =>
  Array.isArray(v) ? v.filter((r): r is Record<string, unknown> => typeof r === 'object' && r !== null && !Array.isArray(r)) : [];
const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Record<string, unknown>)[key] : undefined);

// ----------------------------------------------------------------- candles

function candle(t: unknown, o: unknown, h: unknown, l: unknown, c: unknown, v: unknown, scale = 1): ChartCandle | null {
  const time = num(t);
  const open = num(o);
  const high = num(h);
  const low = num(l);
  const close = num(c);
  const volume = num(v);
  if (time === null || time <= 0 || open === null || high === null || low === null || close === null || volume === null) return null;
  if (open <= 0 || high <= 0 || low <= 0 || close <= 0 || volume < 0 || high < low) return null;
  return { t: time * scale, o: open, h: high, l: low, c: close, v: volume };
}

/** Oldest first, one candle per open time (the last one received wins). */
function ascending(candles: Array<ChartCandle | null>): ChartCandle[] {
  const byTime = new Map<number, ChartCandle>();
  for (const c of candles) if (c) byTime.set(c.t, c);
  return [...byTime.values()].sort((a, b) => a.t - b.t);
}

/** Binance and MEXC: `[openTime(ms), open, high, low, close, baseVolume, ...]`. */
function klines(body: unknown): ChartCandle[] {
  return ascending(asRows(body).map((r) => candle(r[0], r[1], r[2], r[3], r[4], r[5])));
}

export const parseBinanceCandles = klines;
export const parseMexcCandles = klines;

/** KuCoin: `[time(s), open, CLOSE, HIGH, LOW, volume, turnover]`, newest first. Note close comes before high and low. */
export function parseKucoinCandles(body: unknown): ChartCandle[] {
  return ascending(asRows(field(body, 'data')).map((r) => candle(r[0], r[1], r[3], r[4], r[2], r[5], 1000)));
}

/** OKX: `[ts(ms), open, high, low, close, vol, volCcy, volCcyQuote, confirm]`, newest first. */
export function parseOkxCandles(body: unknown): ChartCandle[] {
  return ascending(asRows(field(body, 'data')).map((r) => candle(r[0], r[1], r[2], r[3], r[4], r[5])));
}

/** Bitget: `[openTime(ms), open, high, low, close, baseVolume, quoteVolume, usdtVolume]`, oldest first. */
export function parseBitgetCandles(body: unknown): ChartCandle[] {
  return ascending(asRows(field(body, 'data')).map((r) => candle(r[0], r[1], r[2], r[3], r[4], r[5])));
}

// ------------------------------------------------------------------- depth

interface Book {
  bids: DepthLevel[];
  asks: DepthLevel[];
}

function levels(v: unknown): DepthLevel[] {
  const out: DepthLevel[] = [];
  for (const r of asRows(v)) {
    const price = num(r[0]);
    const qty = num(r[1]);
    if (price !== null && qty !== null && price > 0 && qty > 0) out.push([price, qty]);
  }
  return out;
}

function book(source: unknown): Book {
  return {
    bids: levels(field(source, 'bids')).sort((a, b) => b[0] - a[0]),
    asks: levels(field(source, 'asks')).sort((a, b) => a[0] - b[0]),
  };
}

/** Binance and MEXC: `{bids: [[price, qty]], asks: [[price, qty]]}`. */
export const parseBinanceDepth = (body: unknown): Book => book(body);
export const parseMexcDepth = (body: unknown): Book => book(body);
/** KuCoin: `{data: {bids, asks, time, sequence}}`. */
export const parseKucoinDepth = (body: unknown): Book => book(field(body, 'data'));
/** OKX: `{data: [{bids: [[price, size, deprecated, orders]], asks, ts}]}`. */
export function parseOkxDepth(body: unknown): Book {
  const data = field(body, 'data');
  return book(Array.isArray(data) ? data[0] : undefined);
}

/** Bitget: `{data: {asks, bids, ts}}` with `[price, size]` as text. */
export const parseBitgetDepth = (body: unknown): Book => book(field(body, 'data'));

// ------------------------------------------------------------------ trades

/** Newest first. `laterIsNewer` says whether, for trades with the same time, a later list position is the newer one. */
function newestFirst(trades: PublicTrade[], laterIsNewer: boolean): PublicTrade[] {
  return trades
    .map((trade, i) => ({ trade, i }))
    .sort((a, b) => b.trade.t - a.trade.t || (laterIsNewer ? b.i - a.i : a.i - b.i))
    .map((x) => x.trade);
}

function trade(id: string, t: unknown, price: unknown, qty: unknown, side: 'buy' | 'sell' | null): PublicTrade | null {
  const time = num(t);
  const p = num(price);
  const q = num(qty);
  if (time === null || time <= 0 || p === null || p <= 0 || q === null || q <= 0 || side === null) return null;
  return { id, t: time, price: p, qty: q, side };
}

/**
 * Binance and MEXC: `[{id, price, qty, time, isBuyerMaker}]`, oldest first. `isBuyerMaker` means the buyer was the
 * resting order, so the TAKER sold. MEXC sends `id: null`, so a missing id is made from the trade itself.
 */
function takerFlagTrades(body: unknown): PublicTrade[] {
  const out: PublicTrade[] = [];
  asObjects(body).forEach((r, i) => {
    const side = r.isBuyerMaker === true ? 'sell' : r.isBuyerMaker === false ? 'buy' : null;
    const rawId = typeof r.id === 'number' || typeof r.id === 'string' ? String(r.id) : '';
    const made = trade(rawId || `${String(r.time)}:${String(r.price)}:${String(r.qty)}:${i}`, r.time, r.price, r.qty, side);
    if (made) out.push(made);
  });
  return newestFirst(out, true);
}

export const parseBinanceTrades = takerFlagTrades;
export const parseMexcTrades = takerFlagTrades;

/** KuCoin: `{data: [{tradeId, price, size, side, time(ns)}]}`, oldest first, `side` is the taker side. */
export function parseKucoinTrades(body: unknown): PublicTrade[] {
  const out: PublicTrade[] = [];
  for (const r of asObjects(field(body, 'data'))) {
    const side = r.side === 'buy' || r.side === 'sell' ? r.side : null;
    // Nanoseconds are past what a double stores exactly, so a string is cut, and a number is rounded after dividing.
    const ms = typeof r.time === 'string' && /^\d{16,}$/.test(r.time) ? Number(r.time.slice(0, -6)) : num(r.time) === null ? null : Math.round((num(r.time) as number) / 1e6);
    const id = typeof r.tradeId === 'string' || typeof r.tradeId === 'number' ? String(r.tradeId) : String(r.sequence ?? '');
    const made = trade(id || `${String(ms)}:${String(r.price)}`, ms, r.price, r.size, side);
    if (made) out.push(made);
  }
  return newestFirst(out, true);
}

/** OKX: `{data: [{tradeId, px, sz, side, ts(ms)}]}`, newest first, `side` is the taker side. */
export function parseOkxTrades(body: unknown): PublicTrade[] {
  const out: PublicTrade[] = [];
  for (const r of asObjects(field(body, 'data'))) {
    const side = r.side === 'buy' || r.side === 'sell' ? r.side : null;
    const id = typeof r.tradeId === 'string' || typeof r.tradeId === 'number' ? String(r.tradeId) : '';
    const made = trade(id || `${String(r.ts)}:${String(r.px)}`, r.ts, r.px, r.sz, side);
    if (made) out.push(made);
  }
  return newestFirst(out, false);
}

/** Bitget: `{data: [{tradeId, side, price, size, ts(ms)}]}`, newest first, `side` is the taker side. */
export function parseBitgetTrades(body: unknown): PublicTrade[] {
  const out: PublicTrade[] = [];
  for (const r of asObjects(field(body, 'data'))) {
    const side = r.side === 'buy' || r.side === 'sell' ? r.side : null;
    const id = typeof r.tradeId === 'string' || typeof r.tradeId === 'number' ? String(r.tradeId) : '';
    const made = trade(id || `${String(r.ts)}:${String(r.price)}`, r.ts, r.price, r.size, side);
    if (made) out.push(made);
  }
  return newestFirst(out, false);
}
