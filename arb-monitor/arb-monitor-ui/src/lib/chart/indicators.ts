import type { ChartCandle } from '@arb-monitor/shared-types';

/*
 * Technical indicators. Each takes plain numbers and returns an array of the SAME LENGTH, with NaN where the
 * indicator has not warmed up yet (the renderer skips NaN, so a line simply starts later). Nothing is guessed to fill
 * a gap.
 */

const blank = (n: number): number[] => new Array<number>(n).fill(NaN);

/** Simple moving average of the last `period` values. */
export function sma(values: readonly number[], period: number): number[] {
  const out = blank(values.length);
  if (period < 1) return out;
  for (let i = period - 1; i < values.length; i++) {
    let sum = 0;
    let ok = true;
    for (let j = i - period + 1; j <= i; j++) {
      if (!Number.isFinite(values[j])) {
        ok = false;
        break;
      }
      sum += values[j];
    }
    if (ok) out[i] = sum / period;
  }
  return out;
}

/**
 * Exponential moving average, seeded with the simple average of the first `period` values (the standard way), then
 * weighting each new value by 2 / (period + 1). Leading NaN in the input (for example a MACD line) is skipped.
 */
export function ema(values: readonly number[], period: number): number[] {
  const out = blank(values.length);
  if (period < 1) return out;
  let start = -1;
  for (let i = 0; i + period <= values.length; i++) {
    let ok = true;
    for (let j = i; j < i + period; j++) {
      if (!Number.isFinite(values[j])) {
        ok = false;
        break;
      }
    }
    if (ok) {
      start = i;
      break;
    }
  }
  if (start < 0) return out;
  const k = 2 / (period + 1);
  const seedIndex = start + period - 1;
  let prev = values.slice(start, seedIndex + 1).reduce((a, b) => a + b, 0) / period;
  out[seedIndex] = prev;
  for (let i = seedIndex + 1; i < values.length; i++) {
    if (!Number.isFinite(values[i])) break;
    prev = prev + k * (values[i] - prev);
    out[i] = prev;
  }
  return out;
}

/** Relative strength index with Wilder's smoothing: 0 to 100, 100 when nothing fell, 0 when nothing rose, 50 when flat. */
export function rsi(values: readonly number[], period = 14): number[] {
  const out = blank(values.length);
  if (period < 1 || values.length <= period) return out;
  const toRsi = (gain: number, loss: number): number => (loss === 0 ? (gain === 0 ? 50 : 100) : 100 - 100 / (1 + gain / loss));
  let gain = 0;
  let loss = 0;
  for (let i = 1; i <= period; i++) {
    const d = values[i] - values[i - 1];
    if (d > 0) gain += d;
    else loss -= d;
  }
  gain /= period;
  loss /= period;
  out[period] = toRsi(gain, loss);
  for (let i = period + 1; i < values.length; i++) {
    const d = values[i] - values[i - 1];
    gain = (gain * (period - 1) + (d > 0 ? d : 0)) / period;
    loss = (loss * (period - 1) + (d < 0 ? -d : 0)) / period;
    out[i] = toRsi(gain, loss);
  }
  return out;
}

export interface MacdResult {
  macd: number[];
  signal: number[];
  histogram: number[];
}

/** MACD: the fast EMA minus the slow EMA, the EMA of that as a signal line, and the gap between the two. */
export function macd(values: readonly number[], fast = 12, slow = 26, signalPeriod = 9): MacdResult {
  const f = ema(values, fast);
  const s = ema(values, slow);
  const line = values.map((_, i) => (Number.isFinite(f[i]) && Number.isFinite(s[i]) ? f[i] - s[i] : NaN));
  const signal = ema(line, signalPeriod);
  const histogram = line.map((v, i) => (Number.isFinite(v) && Number.isFinite(signal[i]) ? v - signal[i] : NaN));
  return { macd: line, signal, histogram };
}

export interface BollingerResult {
  mid: number[];
  upper: number[];
  lower: number[];
}

/** Bollinger bands: the moving average, and `mult` population standard deviations above and below it. */
export function bollinger(values: readonly number[], period = 20, mult = 2): BollingerResult {
  const mid = sma(values, period);
  const upper = blank(values.length);
  const lower = blank(values.length);
  for (let i = 0; i < values.length; i++) {
    if (!Number.isFinite(mid[i])) continue;
    let sumSq = 0;
    for (let j = i - period + 1; j <= i; j++) sumSq += (values[j] - mid[i]) ** 2;
    const sd = Math.sqrt(sumSq / period);
    upper[i] = mid[i] + mult * sd;
    lower[i] = mid[i] - mult * sd;
  }
  return { mid, upper, lower };
}

const DAY_MS = 86_400_000;

/** Volume-weighted average price of the typical price (high + low + close) / 3, starting afresh at every UTC midnight. */
export function vwap(candles: readonly ChartCandle[]): number[] {
  const out = blank(candles.length);
  let day = NaN;
  let pv = 0;
  let vol = 0;
  candles.forEach((c, i) => {
    const d = Math.floor(c.t / DAY_MS);
    if (d !== day) {
      day = d;
      pv = 0;
      vol = 0;
    }
    pv += ((c.h + c.l + c.c) / 3) * c.v;
    vol += c.v;
    if (vol > 0) out[i] = pv / vol;
  });
  return out;
}

/** Moving average of the traded volume. */
export const volumeSma = (candles: readonly ChartCandle[], period: number): number[] =>
  sma(candles.map((c) => c.v), period);
