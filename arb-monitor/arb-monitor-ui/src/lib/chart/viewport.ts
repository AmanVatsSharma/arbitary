import type { ChartCandle } from '@arb-monitor/shared-types';

/*
 * The horizontal axis is by BAR INDEX, not by time, so a market that is closed overnight (or a quiet pair) leaves no
 * gaps. The viewport is two numbers: how many pixels each bar takes, and which bar index sits at the right edge
 * (a fraction means a half-scrolled bar; a value past the last bar leaves white space for the future).
 */

export interface Viewport {
  /** Pixels per bar. */
  barSpacing: number;
  /** The bar index at the right edge of the plot. */
  rightIndex: number;
}

export const BAR_SPACING = { min: 2, max: 60, default: 9 } as const;
/** White space, in bars, left after the newest candle when the chart is fitted to the latest data. */
export const RIGHT_PAD_BARS = 8;
/** How far into the future the chart may be scrolled, as a share of the screen. */
const MAX_FUTURE_SHARE = 0.6;
/** Bars that always stay reachable on screen when scrolled far back. */
const MIN_BARS_IN_VIEW = 3;

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** The x of a bar's centre. The last bar's right edge touches the plot's right edge when `rightIndex` is its index. */
export const xOfIndex = (vp: Viewport, width: number, index: number): number => width - (vp.rightIndex - index) * vp.barSpacing - vp.barSpacing / 2;

/** The (fractional) bar index whose centre is at x. */
export const indexAtX = (vp: Viewport, width: number, x: number): number => vp.rightIndex - (width - x - vp.barSpacing / 2) / vp.barSpacing;

/** The nearest bar to x, limited to the data (0 to n-1). */
export const barAtX = (vp: Viewport, width: number, x: number, n: number): number => clamp(Math.round(indexAtX(vp, width, x)), 0, Math.max(0, n - 1));

/** The first and last bar that touch the view (bars on the edge count, so nothing pops in at the border), or null. */
export function visibleRange(vp: Viewport, width: number, n: number): { from: number; to: number } | null {
  if (n <= 0) return null;
  const from = Math.max(0, Math.floor(vp.rightIndex - width / vp.barSpacing));
  const to = Math.min(n - 1, Math.ceil(vp.rightIndex));
  return from > to ? null : { from, to };
}

/** Scales the bar width by `factor`, keeping the bar under `anchorX` exactly where it is. */
export function zoomAt(vp: Viewport, factor: number, anchorX: number, width: number): Viewport {
  const anchorIndex = indexAtX(vp, width, anchorX);
  const barSpacing = clamp(vp.barSpacing * factor, BAR_SPACING.min, BAR_SPACING.max);
  return { barSpacing, rightIndex: anchorIndex + (width - anchorX - barSpacing / 2) / barSpacing };
}

/** Dragging by `dx` pixels: right shows earlier bars, left shows later ones. */
export const panBy = (vp: Viewport, dx: number): Viewport => ({ barSpacing: vp.barSpacing, rightIndex: vp.rightIndex - dx / vp.barSpacing });

/** Keeps the chart reachable: some future white space is fine, but never an empty screen. */
export function clampViewport(vp: Viewport, width: number, n: number): Viewport {
  const maxRight = n - 1 + Math.floor((width / vp.barSpacing) * MAX_FUTURE_SHARE);
  const minRight = Math.min(n - 1, MIN_BARS_IN_VIEW);
  return { barSpacing: vp.barSpacing, rightIndex: clamp(vp.rightIndex, minRight, Math.max(minRight, maxRight)) };
}

/** The newest bars, with a little room on the right. */
export function fitLatest(n: number, barSpacing: number = BAR_SPACING.default): Viewport {
  return { barSpacing, rightIndex: n - 1 + RIGHT_PAD_BARS };
}

/**
 * The price range to show: every high and low of the visible bars (and any overlay values, skipping gaps), widened by
 * 8% on each side so candles never touch the edges. Null when there is nothing to range over.
 */
export function autoRange(
  candles: readonly ChartCandle[],
  from: number,
  to: number,
  overlays: ReadonlyArray<ArrayLike<number>> = [],
): { min: number; max: number } | null {
  let min = Infinity;
  let max = -Infinity;
  for (let i = Math.max(0, from); i <= Math.min(candles.length - 1, to); i++) {
    const c = candles[i];
    if (c.l < min) min = c.l;
    if (c.h > max) max = c.h;
    for (const series of overlays) {
      const v = series[i];
      if (v === undefined || !Number.isFinite(v)) continue;
      if (v < min) min = v;
      if (v > max) max = v;
    }
  }
  if (!Number.isFinite(min) || !Number.isFinite(max)) return null;
  const span = max - min;
  const pad = span > 0 ? span * 0.08 : Math.abs(max) * 0.005 || 1;
  return { min: min - pad, max: max + pad };
}
