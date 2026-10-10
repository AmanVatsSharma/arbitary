import type { ChartInterval } from '@arb-monitor/shared-types';

/*
 * Text for the chart's axes and crosshair. Everything is UTC, the same clock the exchanges use for candles, so the
 * labels never shift with the viewer's time zone. (`fmtCompact` is for the volume axis only: money elsewhere in the
 * app is never abbreviated.)
 */

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const pad = (n: number) => String(n).padStart(2, '0');
const dayKey = (t: number) => Math.floor(t / 86_400_000);
const isDaily = (interval: ChartInterval) => interval === '1d' || interval === '1w';

/** How many decimals are needed to write `step` exactly (0.5 needs 1, 0.0000002 needs 7). */
export function priceDecimals(step: number): number {
  const s = String(step);
  const exp = /e-(\d+)$/.exec(s);
  if (exp) {
    const mantissa = s.split('e')[0];
    return Number(exp[1]) + (mantissa.split('.')[1]?.length ?? 0);
  }
  return s.split('.')[1]?.length ?? 0;
}

export const formatAxisPrice = (price: number, decimals: number): string =>
  price.toLocaleString('en-US', { minimumFractionDigits: decimals, maximumFractionDigits: decimals });

/** 1.23K, 1.50M, 2.50B for the volume axis; small values keep two significant decimals. */
export function fmtCompact(v: number): string {
  if (!Number.isFinite(v)) return '-';
  const a = Math.abs(v);
  if (a >= 1e9) return `${(v / 1e9).toFixed(2)}B`;
  if (a >= 1e6) return `${(v / 1e6).toFixed(2)}M`;
  if (a >= 1e3) return `${(v / 1e3).toFixed(2)}K`;
  if (v === 0) return '0';
  return a >= 100 ? v.toFixed(0) : a >= 10 ? v.toFixed(1) : v.toFixed(2);
}

/** A label for a bar on the time axis: the clock inside a day, the date when the day changes (for daily bars: day, month, year). */
export function formatTimeLabel(t: number, interval: ChartInterval, prevT?: number): string {
  const d = new Date(t);
  if (isDaily(interval)) {
    if (prevT !== undefined) {
      const p = new Date(prevT);
      if (p.getUTCFullYear() !== d.getUTCFullYear()) return String(d.getUTCFullYear());
      if (p.getUTCMonth() !== d.getUTCMonth()) return MONTHS[d.getUTCMonth()];
    }
    return String(d.getUTCDate());
  }
  if (prevT !== undefined && dayKey(prevT) !== dayKey(t)) return `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]}`;
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** "Sat 10 Oct 2026  09:30" (UTC); daily and weekly bars carry the date only. */
export function crosshairTime(t: number, interval: ChartInterval): string {
  const d = new Date(t);
  const date = `${WEEKDAYS[d.getUTCDay()]} ${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;
  return isDaily(interval) ? date : `${date}  ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

/** Time left in a candle: 12:34, 1:02:34, or 1d 01h. */
export function formatCountdown(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000));
  const days = Math.floor(s / 86_400);
  const hours = Math.floor((s % 86_400) / 3600);
  const minutes = Math.floor((s % 3600) / 60);
  const seconds = s % 60;
  if (days > 0) return `${days}d ${pad(hours)}h`;
  if (hours > 0) return `${hours}:${pad(minutes)}:${pad(seconds)}`;
  return `${pad(minutes)}:${pad(seconds)}`;
}

/** Spacings that fall on round clock times, in ms: a label is placed where the bar's open time is a multiple of one. */
const TICK_SPANS = [
  60e3, 120e3, 300e3, 600e3, 900e3, 1800e3, 3600e3, 7200e3, 10800e3, 14400e3, 21600e3, 43200e3,
  86400e3, 172800e3, 604800e3, 1209600e3, 2592000e3, 7776000e3, 31536000e3,
];

/**
 * Which bars get a label on the time axis: those whose open time is a multiple of the smallest round clock span that
 * leaves at least `minLabelPx` between labels. Because it depends on the bar's time and not its position, the labels
 * stay put while the chart is panned.
 */
export function timeTickIndices(
  times: readonly number[],
  from: number,
  to: number,
  intervalMs: number,
  barSpacing: number,
  minLabelPx: number,
): number[] {
  if (times.length === 0) return [];
  const span = TICK_SPANS.find((s) => s >= intervalMs && (s / intervalMs) * barSpacing >= minLabelPx) ?? TICK_SPANS[TICK_SPANS.length - 1];
  const out: number[] = [];
  for (let i = Math.max(0, from); i <= Math.min(times.length - 1, to); i++) if (times[i] % span === 0) out.push(i);
  return out;
}
