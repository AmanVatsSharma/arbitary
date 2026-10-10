import type { ChartCandle } from '@arb-monitor/shared-types';
import { bollinger, ema, macd, rsi, sma, vwap, type BollingerResult, type MacdResult } from './indicators';
import { computeLayout, type ChartLayout, type PaneId } from './layout';
import type { IndicatorKey } from './prefs';
import type { Geometry } from './render';
import { makePriceScale, niceTicks } from './scale';
import { autoRange, visibleRange, type Viewport } from './viewport';

/*
 * Everything the painter and the pointer handling need to agree on, worked out once per frame from the data, the
 * viewport and the user's settings: the layout, which bars are in view, the price scale, the indicator panes and
 * their scales. Pure, so the geometry is covered by tests instead of being checked by eye.
 */

export interface IndicatorSet {
  sma20?: number[];
  sma50?: number[];
  ema21?: number[];
  ema200?: number[];
  bb?: BollingerResult;
  vwap?: number[];
  rsi?: number[];
  macd?: MacdResult;
}

/** The indicators that are switched on, computed over the whole series (so they are warm by the time they scroll in). */
export function computeIndicatorSet(candles: readonly ChartCandle[], enabled: readonly IndicatorKey[]): IndicatorSet {
  const closes = candles.map((c) => c.c);
  const on = (k: IndicatorKey) => enabled.includes(k);
  const set: IndicatorSet = {};
  if (on('sma20')) set.sma20 = sma(closes, 20);
  if (on('sma50')) set.sma50 = sma(closes, 50);
  if (on('ema21')) set.ema21 = ema(closes, 21);
  if (on('ema200')) set.ema200 = ema(closes, 200);
  if (on('bb')) set.bb = bollinger(closes, 20, 2);
  if (on('vwap')) set.vwap = vwap(candles);
  if (on('rsi')) set.rsi = rsi(closes, 14);
  if (on('macd')) set.macd = macd(closes, 12, 26, 9);
  return set;
}

/** The lines that share the price axis with the candles (so the price range must cover them). */
export function overlaySeries(set: IndicatorSet): number[][] {
  return [set.sma20, set.sma50, set.ema21, set.ema200, set.bb?.upper, set.bb?.lower, set.vwap].filter((s): s is number[] => s !== undefined);
}

/** RSI then MACD, in a fixed order, for the indicators that are on. */
export function activePanes(enabled: readonly IndicatorKey[]): PaneId[] {
  const out: PaneId[] = [];
  if (enabled.includes('rsi')) out.push('rsi');
  if (enabled.includes('macd')) out.push('macd');
  return out;
}

export interface PaneFrame {
  id: PaneId;
  g: Geometry;
}

export interface Frame {
  layout: ChartLayout;
  range: { from: number; to: number } | null;
  /** The main price pane, or null when there are no candles in view. `g.rect` is the whole main area. */
  main: Geometry | null;
  panes: PaneFrame[];
  /** Price values for the horizontal grid and the price axis. */
  yTicks: number[];
}

/** Share of the volume area that candles may not reach into (volume bars are drawn over the bottom of the main pane). */
const VOLUME_RESERVE = 0.85;

export function computeFrame(i: {
  width: number;
  height: number;
  candles: readonly ChartCandle[];
  vp: Viewport;
  log: boolean;
  enabled: readonly IndicatorKey[];
  set: IndicatorSet;
}): Frame {
  const layout = computeLayout({ width: i.width, height: i.height, panes: activePanes(i.enabled), showVolume: i.enabled.includes('volume') });
  const range = visibleRange(i.vp, layout.plotW, i.candles.length);
  if (!range) return { layout, range: null, main: null, panes: [], yTicks: [] };

  const priceRange = autoRange(i.candles, range.from, range.to, overlaySeries(i.set));
  if (!priceRange) return { layout, range, main: null, panes: [], yTicks: [] };
  const priceH = Math.max(1, layout.main.h - (layout.volume ? Math.round(layout.volume.h * VOLUME_RESERVE) : 0));
  const scale = makePriceScale({ min: priceRange.min, max: priceRange.max, top: layout.main.y, height: priceH, log: i.log });
  const main: Geometry = { rect: layout.main, vp: i.vp, from: range.from, to: range.to, scale };

  const panes: PaneFrame[] = layout.panes.map((p) => {
    let min = 0;
    let max = 100;
    if (p.id === 'macd' && i.set.macd) {
      let m = 0;
      for (let k = range.from; k <= range.to; k++) {
        for (const series of [i.set.macd.macd, i.set.macd.signal, i.set.macd.histogram]) {
          const v = series[k];
          if (Number.isFinite(v)) m = Math.max(m, Math.abs(v));
        }
      }
      m = (m || 1) * 1.1;
      min = -m;
      max = m;
    }
    const paneScale = makePriceScale({ min, max, top: p.y + 6, height: Math.max(1, p.h - 12), log: false });
    return { id: p.id, g: { rect: p, vp: i.vp, from: range.from, to: range.to, scale: paneScale } };
  });

  return { layout, range, main, panes, yTicks: niceTicks(scale.min, scale.max, Math.max(2, Math.floor(priceH / 55))) };
}
