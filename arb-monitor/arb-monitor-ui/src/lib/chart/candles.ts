import type { ChartCandle } from '@arb-monitor/shared-types';

/*
 * Pure operations on candle arrays (ascending by open time). Nothing here mutates its input: React state holds these
 * arrays, so every function returns a new one.
 */

/** Index of the candle that opened at `t`, or -1. */
function indexOfTime(candles: readonly ChartCandle[], t: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].t === t) return mid;
    if (candles[mid].t < t) lo = mid + 1;
    else hi = mid - 1;
  }
  return -1;
}

/**
 * Folds a fresh poll of the latest candles into what is held: the newest candle is replaced as it forms, newer ones are
 * appended, a revised earlier one is corrected in place, and anything older than everything held is ignored (a hole in
 * the history would be worse than a missing candle).
 */
export function mergeLatest(existing: readonly ChartCandle[], incoming: readonly ChartCandle[]): ChartCandle[] {
  const out = existing.slice();
  for (const candle of incoming) {
    const last = out[out.length - 1];
    if (!last || candle.t > last.t) out.push(candle);
    else if (candle.t === last.t) out[out.length - 1] = candle;
    else {
      const i = indexOfTime(out, candle.t);
      if (i >= 0) out[i] = candle;
    }
  }
  return out;
}

/** Puts older candles in front of what is held, dropping anything that overlaps it, keeping time order. */
export function prependOlder(existing: readonly ChartCandle[], older: readonly ChartCandle[]): ChartCandle[] {
  const firstHeld = existing.length > 0 ? existing[0].t : Infinity;
  const byTime = new Map<number, ChartCandle>();
  for (const c of older) if (c.t < firstHeld) byTime.set(c.t, c);
  return [...[...byTime.values()].sort((a, b) => a.t - b.t), ...existing];
}

/** Heikin-Ashi candles: smoothed bars that make a trend easier to see. Time and volume are kept. */
export function toHeikinAshi(candles: readonly ChartCandle[]): ChartCandle[] {
  const out: ChartCandle[] = [];
  for (const c of candles) {
    const prev = out[out.length - 1];
    const close = (c.o + c.h + c.l + c.c) / 4;
    const open = prev ? (prev.o + prev.c) / 2 : (c.o + c.c) / 2;
    out.push({ t: c.t, o: open, h: Math.max(c.h, open, close), l: Math.min(c.l, open, close), c: close, v: c.v });
  }
  return out;
}

export interface WindowStats {
  open: number;
  high: number;
  low: number;
  close: number;
  /** Base-asset volume. */
  volume: number;
  change: number;
  changePct: number;
  count: number;
}

/** Open, high, low, close, volume and change over the candles that were running at or after `fromT`; null if none. */
export function windowStats(candles: readonly ChartCandle[], fromT: number, intervalMs: number): WindowStats | null {
  const inside = candles.filter((c) => c.t + intervalMs > fromT);
  if (inside.length === 0) return null;
  const open = inside[0].o;
  const close = inside[inside.length - 1].c;
  return {
    open,
    high: Math.max(...inside.map((c) => c.h)),
    low: Math.min(...inside.map((c) => c.l)),
    close,
    volume: inside.reduce((s, c) => s + c.v, 0),
    change: close - open,
    changePct: open > 0 ? ((close - open) / open) * 100 : 0,
    count: inside.length,
  };
}

/** Milliseconds until the running candle closes; zero (never negative) once it should have. */
export const countdownMs = (lastOpenT: number, intervalMs: number, now: number): number => Math.max(0, lastOpenT + intervalMs - now);
