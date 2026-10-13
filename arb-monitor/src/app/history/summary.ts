import type {
  ExchangeType, HistoryDay, HistoryFill, HistoryOrder, HistoryPair, HistoryStatusGroup, LedgerStatus, OrderSource, PairStatus,
} from '@arb-monitor/shared-types';

/*
 * Pure functions behind the order history: days (UTC, the same day the daily order limit counts), the fee of a fill in
 * USD where it can be worked out, an order with its fills, a buy-and-sell pair with its net result, and the totals of a
 * day. Nothing here reads a database or a clock. Only types come from @arb-monitor/shared-types.
 */

/** One row of `arb_orders`, with the times as epoch ms. */
export interface LedgerOrderRow {
  id: string;
  exchange: ExchangeType;
  symbol: string | null;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  size: number;
  price: number | null;
  status: LedgerStatus;
  filledSize: number;
  avgFillPrice: number | null;
  notionalUsd: number | null;
  createdAt: number;
  updatedAt: number;
  exchangeOrderId: string | null;
  reason: string | null;
  source: string | null;
  pairId: string | null;
}

/** One row of `arb_fills`. */
export interface LedgerFillRow {
  id: string;
  orderId: string;
  filledAt: number;
  price: number;
  size: number;
  fee: number;
  feeAsset: string | null;
}

// ------------------------------------------------------------------- days

const DAY_MS = 86_400_000;
/** The widest range one request may cover: about three months, which is plenty for a daily view and keeps a request small. */
export const MAX_RANGE_DAYS = 92;

export const dayOf = (ms: number): string => new Date(ms).toISOString().slice(0, 10);
export const startOfDay = (day: string): number => Date.parse(`${day}T00:00:00.000Z`);

/** A real calendar day written YYYY-MM-DD (so 2026-02-30 is not one). */
export function isDay(s: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const ms = startOfDay(s);
  return Number.isFinite(ms) && dayOf(ms) === s;
}

/** Every day from `from` to `to` inclusive, oldest first; empty when backwards or wider than MAX_RANGE_DAYS. */
export function daysBetween(from: string, to: string): string[] {
  if (!isDay(from) || !isDay(to)) return [];
  const a = startOfDay(from);
  const b = startOfDay(to);
  const n = Math.round((b - a) / DAY_MS) + 1;
  if (n < 1 || n > MAX_RANGE_DAYS) return [];
  return Array.from({ length: n }, (_, i) => dayOf(a + i * DAY_MS));
}

// ----------------------------------------------------------------- status

const OPEN: ReadonlySet<LedgerStatus> = new Set(['pending', 'submitted', 'open', 'partially_filled']);
const STALE: ReadonlySet<LedgerStatus> = new Set(['pending', 'submitted', 'open', 'partially_filled', 'unknown']);

export function statusGroup(status: LedgerStatus): Exclude<HistoryStatusGroup, 'all'> {
  if (status === 'filled') return 'filled';
  if (OPEN.has(status)) return 'open';
  if (status === 'cancelled') return 'cancelled';
  if (status === 'failed') return 'failed';
  return 'unconfirmed';
}

// ------------------------------------------------------------------- fees

const DOLLAR_COINS = new Set(['USDT', 'USDC', 'USD', 'BUSD']);

/**
 * A fee in USD: as it is when paid in a dollar coin, times the price when paid in the coin that was traded, and null for
 * anything else (an exchange token such as BGB or KCS: its price is not known here). A zero fee is zero in any coin.
 */
export function feeUsdOf(fee: number, asset: string | null, price: number, base: string | null): number | null {
  if (fee === 0) return 0;
  const a = (asset ?? '').toUpperCase();
  if (DOLLAR_COINS.has(a)) return fee;
  if (base !== null && a === base.toUpperCase() && price > 0) return fee * price;
  return null;
}

const baseOf = (symbol: string | null): string | null => (symbol ? symbol.replace(/USDT$/, '') : null);

const sourceOf = (s: string | null): OrderSource => (s === 'pair' || s === 'trader' ? s : 'manual');

// ----------------------------------------------------------------- orders

export function toHistoryOrder(r: LedgerOrderRow, fills: readonly LedgerFillRow[]): HistoryOrder {
  const base = baseOf(r.symbol);
  const mine: HistoryFill[] = fills
    .filter((f) => f.orderId === r.id)
    .sort((a, b) => a.filledAt - b.filledAt)
    .map((f) => ({
      id: f.id, orderId: f.orderId, at: f.filledAt, price: f.price, size: f.size, fee: f.fee, feeAsset: f.feeAsset,
      feeUsd: feeUsdOf(f.fee, f.feeAsset, f.price, base),
    }));
  const known = mine.map((f) => f.feeUsd).filter((x): x is number => x !== null);
  const filledUsd = r.filledSize > 0 && r.avgFillPrice !== null ? r.filledSize * r.avgFillPrice : mine.length > 0 ? mine.reduce((s, f) => s + f.price * f.size, 0) : null;
  return {
    id: r.id,
    at: r.createdAt,
    updatedAt: r.updatedAt,
    exchange: r.exchange,
    symbol: r.symbol,
    side: r.side,
    type: r.type,
    size: r.size,
    price: r.price,
    status: r.status,
    filledSize: r.filledSize,
    avgFillPrice: r.avgFillPrice,
    notionalUsd: r.notionalUsd,
    filledUsd,
    feeUsd: known.length > 0 ? known.reduce((s, x) => s + x, 0) : null,
    reason: r.reason,
    source: sourceOf(r.source),
    pairId: r.pairId,
    exchangeOrderId: r.exchangeOrderId,
    fills: mine,
    stale: STALE.has(r.status),
  };
}

// ------------------------------------------------------------------ pairs

/** Leftover coin of up to this many USD, or 0.2% of what was bought, is dust (fees taken in coin, rounding), not exposure. */
const DUST_USD = 0.5;
const DUST_FRACTION = 0.002;

/**
 * Buy-and-sell pairs: the orders that share a pair id (the two legs, and the closing order if one had to be sent). The
 * exchange that was meant to buy and the one meant to sell are those of the earliest buy and sell order, so a leg that
 * failed and was closed from the other side is still named for what it was meant to do. Newest pair first.
 */
export function pairsOf(orders: readonly HistoryOrder[]): HistoryPair[] {
  const groups = new Map<string, HistoryOrder[]>();
  for (const o of orders) {
    if (o.pairId === null) continue;
    const g = groups.get(o.pairId);
    if (g) g.push(o);
    else groups.set(o.pairId, [o]);
  }
  const out: HistoryPair[] = [];
  for (const [id, group] of groups) {
    const legs = [...group].sort((a, b) => a.at - b.at);
    const buys = legs.filter((o) => o.side === 'buy');
    const sells = legs.filter((o) => o.side === 'sell');
    const sum = (list: HistoryOrder[], f: (o: HistoryOrder) => number | null): number => list.reduce((s, o) => s + (f(o) ?? 0), 0);
    const buyQty = sum(buys, (o) => o.filledSize);
    const sellQty = sum(sells, (o) => o.filledSize);
    const buyUsd = sum(buys, (o) => o.filledUsd);
    const sellUsd = sum(sells, (o) => o.filledUsd);
    const feesUsd = sum(legs, (o) => o.feeUsd);
    const grossUsd = sellUsd - buyUsd;
    const leftover = buyQty - sellQty;
    const refUsd = Math.max(buyUsd, sellUsd);
    const price = buyQty > 0 ? buyUsd / buyQty : sellQty > 0 ? sellUsd / sellQty : 0;
    const dust = Math.abs(leftover) * price <= Math.max(DUST_USD, DUST_FRACTION * refUsd);
    const exposedQty = dust ? 0 : leftover;
    let status: PairStatus;
    if (legs.some((o) => o.stale)) status = 'open';
    else if (buyQty === 0 && sellQty === 0) status = 'failed';
    else status = exposedQty === 0 ? 'complete' : 'exposed';
    out.push({
      id,
      at: legs[0].at,
      symbol: legs[0].symbol,
      buyExchange: buys[0]?.exchange ?? null,
      sellExchange: sells[0]?.exchange ?? null,
      buyQty,
      sellQty,
      buyUsd,
      sellUsd,
      grossUsd,
      feesUsd,
      netUsd: grossUsd - feesUsd,
      exposedQty,
      status,
      source: legs.some((o) => o.source === 'trader') ? 'trader' : 'pair',
      orderIds: legs.map((o) => o.id),
    });
  }
  return out.sort((a, b) => b.at - a.at);
}

// ------------------------------------------------------------------- days

/** One row per requested day (a day with nothing in it is zeros), oldest first as given. */
export function summarizeDays(orders: readonly HistoryOrder[], pairs: readonly HistoryPair[], days: readonly string[]): HistoryDay[] {
  const byDay = new Map<string, HistoryDay>();
  for (const day of days) {
    byDay.set(day, {
      day, orders: 0, filled: 0, open: 0, cancelled: 0, failed: 0, unconfirmed: 0, buyUsd: 0, sellUsd: 0, feesUsd: 0, feesComplete: true, pairs: 0, pairsNetUsd: 0,
    });
  }
  for (const o of orders) {
    const d = byDay.get(dayOf(o.at));
    if (!d) continue;
    d.orders += 1;
    d[statusGroup(o.status)] += 1;
    if (o.side === 'buy') d.buyUsd += o.filledUsd ?? 0;
    else d.sellUsd += o.filledUsd ?? 0;
    d.feesUsd += o.feeUsd ?? 0;
    if (o.fills.some((f) => f.feeUsd === null)) d.feesComplete = false;
  }
  for (const p of pairs) {
    const d = byDay.get(dayOf(p.at));
    if (!d) continue;
    d.pairs += 1;
    if (p.status === 'complete') d.pairsNetUsd += p.netUsd;
  }
  return days.map((day) => byDay.get(day) as HistoryDay);
}
