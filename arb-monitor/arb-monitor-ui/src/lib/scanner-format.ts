import type { ScanFlag } from '@arb-monitor/shared-types';

/** Signed basis points with one decimal: +2.6 bps, -11.6 bps; a dash for a missing number. */
export function fmtBps(v: number | null | undefined): string {
  if (typeof v !== 'number' || !Number.isFinite(v)) return '-';
  const text = Math.abs(v).toLocaleString('en-US', { minimumFractionDigits: 1, maximumFractionDigits: 1 });
  if (text === '0.0') return '0.0 bps';
  return `${v < 0 ? '-' : '+'}${text} bps`;
}

/**
 * How long a gap stayed open, as the scans saw it. A gap seen in one scan only lived somewhere between nothing and
 * one scan interval, so it is said that way instead of "0 s".
 */
export function lifetimeLabel(ms: number | null | undefined, scanIntervalMs: number): string {
  if (typeof ms !== 'number' || !Number.isFinite(ms) || ms < 0) return '-';
  if (ms === 0) return `under ${Math.round(scanIntervalMs / 1000)} s`;
  const s = Math.round(ms / 1000);
  if (s < 60) return `${s} s`;
  const m = Math.floor(s / 60);
  if (m < 60) return s % 60 === 0 ? `${m} min` : `${m} min ${s % 60} s`;
  const h = Math.floor(m / 60);
  return m % 60 === 0 ? `${h} h` : `${h} h ${m % 60} min`;
}

/** The smaller 24h volume of the two legs, the one that limits what can be traded; null when either is unknown. */
export function minVolume(a: number | null, b: number | null): number | null {
  return a === null || b === null ? null : Math.min(a, b);
}

/** The delay an order would face: the slower of the two venues, since a trade needs both legs. */
export function rttLabel(buyRttMs: number | null, sellRttMs: number | null): string {
  if (buyRttMs === null || sellRttMs === null) return '-';
  return `${Math.max(buyRttMs, sellRttMs)} ms`;
}

const FLAGS: Record<ScanFlag, string> = {
  suspicious_gap: 'Gap too wide to be real: usually the same ticker on two different assets, or a stale price',
  thin: 'Low 24h volume on one side: little can be traded',
  volume_unknown: 'One exchange does not report the 24h volume',
  wide_spread: 'One exchange has a very wide bid-ask spread',
};

export const flagLabel = (flag: ScanFlag): string => FLAGS[flag];

/** Short chip text for a flag. */
export const flagChip = (flag: ScanFlag): string =>
  ({ suspicious_gap: 'gap too wide', thin: 'thin', volume_unknown: 'volume unknown', wide_spread: 'wide spread' })[flag];
