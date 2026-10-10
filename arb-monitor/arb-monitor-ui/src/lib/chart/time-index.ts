import type { ChartCandle } from '@arb-monitor/shared-types';

/*
 * Drawings are anchored to a TIME, but the chart's horizontal axis is by bar index. These convert between the two.
 * Beyond either end of the data the bars are extrapolated at the timeframe's length, so a line can be drawn in the
 * white space to the right of the newest candle and still has a place when new candles arrive.
 */

/** Index of the last candle that opened at or before `t`, or -1. */
function floorIndex(candles: readonly ChartCandle[], t: number): number {
  let lo = 0;
  let hi = candles.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1;
    if (candles[mid].t <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

/** The (fractional) bar index for a time. */
export function indexOfTime(candles: readonly ChartCandle[], t: number, intervalMs: number): number {
  const n = candles.length;
  if (n === 0) return 0;
  if (t < candles[0].t) return (t - candles[0].t) / intervalMs;
  const i = floorIndex(candles, t);
  if (i === n - 1) return n - 1 + (t - candles[n - 1].t) / intervalMs;
  return i + (t - candles[i].t) / (candles[i + 1].t - candles[i].t);
}

/** The time for a (fractional) bar index; the inverse of `indexOfTime`. */
export function timeAtIndex(candles: readonly ChartCandle[], index: number, intervalMs: number): number {
  const n = candles.length;
  if (n === 0) return 0;
  if (index < 0) return candles[0].t + index * intervalMs;
  if (index >= n - 1) return candles[n - 1].t + (index - (n - 1)) * intervalMs;
  const i = Math.floor(index);
  return candles[i].t + (index - i) * (candles[i + 1].t - candles[i].t);
}

/** The candle that was running at `t` (its open is at or before `t` and it has not yet closed), or -1. */
export function barContaining(candles: readonly ChartCandle[], t: number, intervalMs: number): number {
  const i = floorIndex(candles, t);
  return i >= 0 && t < candles[i].t + intervalMs ? i : -1;
}
