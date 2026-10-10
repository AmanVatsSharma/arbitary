import type { ChartCandle } from '@arb-monitor/shared-types';
import { fibLevels, measure, needsSecondPoint, type Anchor, type Drawing } from './drawings';
import type { Rect } from './layout';
import type { PriceScale } from './scale';
import { xOfIndex, type Viewport } from './viewport';

/*
 * The drawing layer. Every function paints onto a minimal canvas-context interface, so what gets drawn can be unit
 * tested with a recording fake; the React component only supplies a real context, the data and the geometry.
 * Coordinates are CSS pixels; the component scales the canvas for the device pixel ratio.
 */

/** The part of CanvasRenderingContext2D used here (a real context satisfies it). */
export interface Ctx2D {
  fillStyle: string | object;
  strokeStyle: string | object;
  lineWidth: number;
  font: string;
  textAlign: string;
  textBaseline: string;
  globalAlpha: number;
  save(): void;
  restore(): void;
  beginPath(): void;
  closePath(): void;
  moveTo(x: number, y: number): void;
  lineTo(x: number, y: number): void;
  rect(x: number, y: number, w: number, h: number): void;
  arc(x: number, y: number, r: number, start: number, end: number): void;
  clip(): void;
  stroke(): void;
  fill(): void;
  fillRect(x: number, y: number, w: number, h: number): void;
  strokeRect(x: number, y: number, w: number, h: number): void;
  fillText(text: string, x: number, y: number): void;
  setLineDash(segments: number[]): void;
  measureText(text: string): { width: number };
}

export interface Theme {
  bg: string;
  panel: string;
  grid: string;
  border: string;
  text: string;
  textDim: string;
  axisBg: string;
  up: string;
  down: string;
  accent: string;
  warn: string;
  crosshair: string;
  /** Colours for indicator lines, in a fixed order. */
  series: string[];
  font: string;
  mono: string;
}

/** Where a pane sits, how the bars map to x, which bars are in view and how prices map to y. */
export interface Geometry {
  rect: Rect;
  vp: Viewport;
  from: number;
  to: number;
  scale: PriceScale;
}

const TWO_PI = Math.PI * 2;
/** x of a bar's centre in the pane's own coordinates. */
const barX = (g: Geometry, i: number): number => g.rect.x + xOfIndex(g.vp, g.rect.w, i);
/** Vertical lines are drawn on half pixels so they stay one crisp pixel wide. */
const crisp = (v: number): number => Math.round(v) + 0.5;
const isUp = (c: ChartCandle): boolean => c.c >= c.o;

// -------------------------------------------------------------------- price series

/** Candles (filled bodies and wicks) or OHLC bars, for the bars in view. */
export function drawCandles(ctx: Ctx2D, theme: Theme, candles: readonly ChartCandle[], g: Geometry, style: 'candles' | 'bars'): void {
  const bodyW = Math.max(1, Math.floor(g.vp.barSpacing * 0.7));
  const tick = Math.max(2, Math.floor(g.vp.barSpacing * 0.35));
  ctx.lineWidth = 1;
  for (const [color, up] of [[theme.up, true], [theme.down, false]] as const) {
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.beginPath();
    for (let i = g.from; i <= g.to; i++) {
      const c = candles[i];
      if (isUp(c) !== up) continue;
      const x = barX(g, i);
      const yH = g.scale.toY(c.h);
      const yL = g.scale.toY(c.l);
      const xc = crisp(x);
      ctx.moveTo(xc, yH);
      ctx.lineTo(xc, yL);
      if (style === 'bars') {
        const yO = g.scale.toY(c.o);
        const yC = g.scale.toY(c.c);
        ctx.moveTo(xc - tick, yO);
        ctx.lineTo(xc, yO);
        ctx.moveTo(xc, yC);
        ctx.lineTo(xc + tick, yC);
      }
    }
    ctx.stroke();
    if (style === 'bars') continue;
    ctx.beginPath();
    for (let i = g.from; i <= g.to; i++) {
      const c = candles[i];
      if (isUp(c) !== up) continue;
      const yO = g.scale.toY(c.o);
      const yC = g.scale.toY(c.c);
      ctx.rect(Math.round(barX(g, i) - bodyW / 2), Math.round(Math.min(yO, yC)), bodyW, Math.max(1, Math.round(Math.abs(yC - yO))));
    }
    ctx.fill();
  }
}

/** A polyline through the values in view, broken at gaps (NaN). Nothing is drawn if there is nothing to draw. */
export function drawLineSeries(ctx: Ctx2D, color: string, values: ArrayLike<number>, g: Geometry, width: number): void {
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.beginPath();
  let pen = false;
  let any = false;
  for (let i = g.from; i <= g.to; i++) {
    const v = values[i];
    if (v === undefined || !Number.isFinite(v)) {
      pen = false;
      continue;
    }
    const x = barX(g, i);
    const y = g.scale.toY(v);
    if (pen) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
    pen = true;
    any = true;
  }
  if (any) ctx.stroke();
}

/** The close as a line, optionally filled down to the bottom of the pane. */
export function drawCloseLine(ctx: Ctx2D, theme: Theme, candles: readonly ChartCandle[], g: Geometry, area: boolean): void {
  const closes = candles.map((c) => c.c);
  if (area) {
    ctx.save();
    ctx.globalAlpha = 0.14;
    ctx.fillStyle = theme.accent;
    ctx.beginPath();
    let started = false;
    let lastX = 0;
    for (let i = g.from; i <= g.to; i++) {
      const x = barX(g, i);
      const y = g.scale.toY(closes[i]);
      if (!started) {
        ctx.moveTo(x, g.rect.y + g.rect.h);
        ctx.lineTo(x, y);
        started = true;
      } else ctx.lineTo(x, y);
      lastX = x;
    }
    if (started) {
      ctx.lineTo(lastX, g.rect.y + g.rect.h);
      ctx.closePath();
      ctx.fill();
    }
    ctx.restore();
  }
  drawLineSeries(ctx, theme.accent, closes, g, 1.75);
}

/** A shaded band between two series (Bollinger). */
export function drawBand(ctx: Ctx2D, color: string, upper: ArrayLike<number>, lower: ArrayLike<number>, g: Geometry): void {
  ctx.save();
  ctx.globalAlpha = 0.08;
  ctx.fillStyle = color;
  ctx.beginPath();
  let first = -1;
  for (let i = g.from; i <= g.to; i++) {
    if (!Number.isFinite(upper[i]) || !Number.isFinite(lower[i])) continue;
    if (first < 0) first = i;
    ctx[first === i ? 'moveTo' : 'lineTo'](barX(g, i), g.scale.toY(upper[i]));
  }
  if (first >= 0) {
    for (let i = g.to; i >= first; i--) if (Number.isFinite(lower[i])) ctx.lineTo(barX(g, i), g.scale.toY(lower[i]));
    ctx.closePath();
    ctx.fill();
  }
  ctx.restore();
}

/** Volume bars along the bottom of the main pane, scaled to the busiest visible candle. */
export function drawVolume(ctx: Ctx2D, theme: Theme, candles: readonly ChartCandle[], g: Geometry): void {
  let max = 0;
  for (let i = g.from; i <= g.to; i++) max = Math.max(max, candles[i].v);
  if (max <= 0) return;
  const w = Math.max(1, Math.floor(g.vp.barSpacing * 0.7));
  ctx.save();
  ctx.globalAlpha = 0.4;
  for (let i = g.from; i <= g.to; i++) {
    const c = candles[i];
    const h = (c.v / max) * g.rect.h;
    ctx.fillStyle = isUp(c) ? theme.up : theme.down;
    ctx.fillRect(Math.round(barX(g, i) - w / 2), g.rect.y + g.rect.h - h, w, h);
  }
  ctx.restore();
}

// ------------------------------------------------------------------ indicator panes

/** RSI pane: the line with the 30, 50 and 70 guides. `g.scale` must map 0 to 100 onto the pane. */
export function drawRsiPane(ctx: Ctx2D, theme: Theme, values: ArrayLike<number>, g: Geometry): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(g.rect.x, g.rect.y, g.rect.w, g.rect.h);
  ctx.clip();
  ctx.lineWidth = 1;
  ctx.strokeStyle = theme.grid;
  ctx.setLineDash([3, 3]);
  for (const level of [30, 50, 70]) {
    const y = crisp(g.scale.toY(level));
    ctx.beginPath();
    ctx.moveTo(g.rect.x, y);
    ctx.lineTo(g.rect.x + g.rect.w, y);
    ctx.stroke();
  }
  ctx.setLineDash([]);
  drawLineSeries(ctx, theme.series[3], values, g, 1.5);
  ctx.restore();
}

/** MACD pane: a histogram (green above zero, red below), the MACD line and the signal line. */
export function drawMacdPane(
  ctx: Ctx2D,
  theme: Theme,
  m: { macd: ArrayLike<number>; signal: ArrayLike<number>; histogram: ArrayLike<number> },
  g: Geometry,
): void {
  ctx.save();
  ctx.beginPath();
  ctx.rect(g.rect.x, g.rect.y, g.rect.w, g.rect.h);
  ctx.clip();
  const zero = g.scale.toY(0);
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(g.rect.x, crisp(zero));
  ctx.lineTo(g.rect.x + g.rect.w, crisp(zero));
  ctx.stroke();
  const w = Math.max(1, Math.floor(g.vp.barSpacing * 0.6));
  ctx.globalAlpha = 0.65;
  for (let i = g.from; i <= g.to; i++) {
    const v = m.histogram[i];
    if (!Number.isFinite(v)) continue;
    const y = g.scale.toY(v);
    ctx.fillStyle = v >= 0 ? theme.up : theme.down;
    ctx.fillRect(Math.round(barX(g, i) - w / 2), Math.min(y, zero), w, Math.max(1, Math.abs(zero - y)));
  }
  ctx.globalAlpha = 1;
  drawLineSeries(ctx, theme.series[0], m.macd, g, 1.4);
  drawLineSeries(ctx, theme.series[1], m.signal, g, 1.4);
  ctx.restore();
}

// -------------------------------------------------------------------------- frame

/** Horizontal grid lines at the price ticks and vertical ones at the time ticks. */
export function drawGrid(ctx: Ctx2D, theme: Theme, rect: Rect, yTicks: number[], xTicks: number[]): void {
  ctx.strokeStyle = theme.grid;
  ctx.lineWidth = 1;
  ctx.beginPath();
  for (const y of yTicks) {
    ctx.moveTo(rect.x, crisp(y));
    ctx.lineTo(rect.x + rect.w, crisp(y));
  }
  for (const x of xTicks) {
    ctx.moveTo(crisp(rect.x + x), rect.y);
    ctx.lineTo(crisp(rect.x + x), rect.y + rect.h);
  }
  ctx.stroke();
}

/** The price labels down the right edge. `ticks` are prices; `scale` turns them into y. */
export function drawPriceAxis(ctx: Ctx2D, theme: Theme, axis: Rect, scale: PriceScale, ticks: number[], format: (p: number) => string): void {
  ctx.fillStyle = theme.axisBg;
  ctx.fillRect(axis.x, axis.y, axis.w, axis.h);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(crisp(axis.x), axis.y);
  ctx.lineTo(crisp(axis.x), axis.y + axis.h);
  ctx.stroke();
  ctx.fillStyle = theme.textDim;
  ctx.font = theme.mono;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  for (const p of ticks) {
    const y = scale.toY(p);
    if (y < axis.y + 6 || y > axis.y + axis.h - 6) continue;
    ctx.fillText(format(p), axis.x + 8, y);
  }
}

/** The time labels along the bottom. `labels` carry their x within the plot. */
export function drawTimeAxis(ctx: Ctx2D, theme: Theme, axis: Rect, labels: Array<{ x: number; text: string }>): void {
  ctx.fillStyle = theme.axisBg;
  ctx.fillRect(axis.x, axis.y, axis.w + 1000, axis.h);
  ctx.strokeStyle = theme.border;
  ctx.lineWidth = 1;
  ctx.beginPath();
  ctx.moveTo(axis.x, crisp(axis.y));
  ctx.lineTo(axis.x + axis.w, crisp(axis.y));
  ctx.stroke();
  ctx.fillStyle = theme.textDim;
  ctx.font = theme.font;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const l of labels) {
    if (l.x < 12 || l.x > axis.w - 12) continue;
    ctx.fillText(l.text, axis.x + l.x, axis.y + axis.h / 2 + 1);
  }
}

/** A label box centred vertically on `y`, with its text centred in it. */
export function drawTag(ctx: Ctx2D, theme: Theme, t: { x: number; y: number; w: number; h: number; text: string; bg: string; fg: string }): void {
  ctx.fillStyle = t.bg;
  ctx.fillRect(t.x, t.y - t.h / 2, t.w, t.h);
  ctx.fillStyle = t.fg;
  ctx.font = theme.mono;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(t.text, t.x + t.w / 2, t.y + 0.5);
}

/** The dashed line at the latest price across the plot, and its tag (with the candle countdown under it) on the axis. */
export function drawLastPriceLine(
  ctx: Ctx2D,
  theme: Theme,
  o: { rect: Rect; axis: Rect; scale: PriceScale; price: number; color: string; label: string; sub?: string },
): void {
  const y = o.scale.toY(o.price);
  if (y < o.rect.y || y > o.rect.y + o.rect.h) return;
  ctx.strokeStyle = o.color;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(o.rect.x, crisp(y));
  ctx.lineTo(o.rect.x + o.rect.w, crisp(y));
  ctx.stroke();
  ctx.setLineDash([]);
  drawTag(ctx, theme, { x: o.axis.x, y, w: o.axis.w, h: 18, text: o.label, bg: o.color, fg: theme.bg });
  if (o.sub) {
    // The countdown sits under the tag, where a price tick label can be: clear that patch of axis first.
    ctx.fillStyle = theme.axisBg;
    ctx.fillRect(o.axis.x + 1, y + 9, o.axis.w - 1, 16);
    ctx.fillStyle = theme.textDim;
    ctx.font = theme.font;
    ctx.textAlign = 'center';
    ctx.fillText(o.sub, o.axis.x + o.axis.w / 2, y + 17);
  }
}

/** The crosshair: guide lines through the pointer, the price on the axis and the time on the time axis. */
export function drawCrosshair(
  ctx: Ctx2D,
  theme: Theme,
  o: { rect: Rect; axis: Rect; timeAxis: Rect; x: number; y: number | null; priceText: string | null; timeText: string },
): void {
  ctx.save();
  ctx.strokeStyle = theme.crosshair;
  ctx.lineWidth = 1;
  ctx.setLineDash([4, 3]);
  ctx.beginPath();
  ctx.moveTo(crisp(o.x), 0);
  ctx.lineTo(crisp(o.x), o.timeAxis.y);
  if (o.y !== null) {
    ctx.moveTo(o.rect.x, crisp(o.y));
    ctx.lineTo(o.rect.x + o.rect.w, crisp(o.y));
  }
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = theme.font;
  const tw = Math.max(70, ctx.measureText(o.timeText).width + 16);
  const tx = Math.min(Math.max(o.x - tw / 2, 0), o.timeAxis.w - tw);
  drawTag(ctx, theme, { x: tx, y: o.timeAxis.y + o.timeAxis.h / 2, w: tw, h: o.timeAxis.h - 4, text: o.timeText, bg: theme.border, fg: theme.text });
  if (o.y !== null && o.priceText !== null) {
    drawTag(ctx, theme, { x: o.axis.x, y: o.y, w: o.axis.w, h: 18, text: o.priceText, bg: theme.border, fg: theme.text });
  }
  ctx.restore();
}

// ------------------------------------------------------------------- drawings

export interface DrawingContext {
  project: (a: Anchor) => { x: number; y: number };
  /** The plot the drawing is clipped to. */
  rect: Rect;
  selected: boolean;
  intervalMs: number;
  fmtPrice?: (p: number) => string;
}

function fmtDuration(ms: number): string {
  const s = Math.abs(Math.round(ms / 1000));
  const d = Math.floor(s / 86_400);
  const h = Math.floor((s % 86_400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  if (d > 0) return `${d}d ${h}h`;
  if (h > 0) return `${h}h ${m}m`;
  return `${m}m`;
}

/** One drawing, clipped to the plot; end handles are shown while it is selected. */
export function drawDrawing(ctx: Ctx2D, theme: Theme, d: Drawing, o: DrawingContext): void {
  const fmt = o.fmtPrice ?? ((p: number) => p.toFixed(2));
  const a = o.project(d.a);
  const b = o.project(d.b);
  const right = o.rect.x + o.rect.w;
  ctx.save();
  ctx.beginPath();
  ctx.rect(o.rect.x, o.rect.y, o.rect.w, o.rect.h);
  ctx.clip();
  ctx.strokeStyle = theme.accent;
  ctx.fillStyle = theme.accent;
  ctx.lineWidth = o.selected ? 2 : 1.5;
  ctx.font = theme.font;
  ctx.textBaseline = 'middle';

  switch (d.kind) {
    case 'trend':
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      break;
    case 'hline':
      ctx.beginPath();
      ctx.moveTo(o.rect.x, crisp(a.y));
      ctx.lineTo(right, crisp(a.y));
      ctx.stroke();
      ctx.textAlign = 'left';
      ctx.fillText(fmt(d.a.p), o.rect.x + 8, a.y - 8);
      break;
    case 'vline':
      ctx.beginPath();
      ctx.moveTo(crisp(a.x), o.rect.y);
      ctx.lineTo(crisp(a.x), o.rect.y + o.rect.h);
      ctx.stroke();
      break;
    case 'rect': {
      ctx.globalAlpha = 0.1;
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.globalAlpha = 1;
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      break;
    }
    case 'fib': {
      const left = Math.min(a.x, b.x);
      ctx.textAlign = 'left';
      ctx.lineWidth = 1;
      fibLevels(d.a, d.b).forEach((level, i) => {
        const y = o.project({ t: d.a.t, p: level.price }).y;
        ctx.globalAlpha = 0.9;
        ctx.strokeStyle = theme.series[i % theme.series.length];
        ctx.fillStyle = theme.series[i % theme.series.length];
        ctx.beginPath();
        ctx.moveTo(left, crisp(y));
        ctx.lineTo(right, crisp(y));
        ctx.stroke();
        ctx.fillText(`${level.ratio} (${fmt(level.price)})`, left + 6, y - 7);
      });
      ctx.globalAlpha = 1;
      ctx.strokeStyle = theme.accent;
      ctx.beginPath();
      ctx.setLineDash([3, 3]);
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      break;
    }
    case 'measure': {
      const m = measure(d.a, d.b, o.intervalMs);
      const color = m.dPrice >= 0 ? theme.up : theme.down;
      ctx.fillStyle = color;
      ctx.strokeStyle = color;
      ctx.globalAlpha = 0.12;
      ctx.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      ctx.globalAlpha = 1;
      ctx.strokeRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y));
      const cx = (a.x + b.x) / 2;
      // Both lines sit above the box; the second one used to land on its top edge.
      const cy = Math.min(a.y, b.y) - 24;
      const sign = m.dPrice >= 0 ? '+' : '-';
      ctx.fillStyle = theme.text;
      ctx.textAlign = 'center';
      ctx.fillText(`${sign}${fmt(Math.abs(m.dPrice))} (${sign}${Math.abs(m.dPct).toFixed(2)}%)`, cx, cy);
      ctx.fillStyle = theme.textDim;
      ctx.fillText(`${Math.abs(m.bars)} bars, ${fmtDuration(m.ms)}`, cx, cy + 13);
      break;
    }
  }

  if (o.selected) {
    ctx.strokeStyle = theme.accent;
    ctx.fillStyle = theme.panel;
    ctx.lineWidth = 1.5;
    for (const p of needsSecondPoint(d.kind) ? [a, b] : [a]) {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, TWO_PI);
      ctx.fill();
      ctx.stroke();
    }
  }
  ctx.restore();
}

// ----------------------------------------------------------- orders and fills

/** An open order as a dashed line across the plot with a label at the right and a cancel box at its end. */
export function drawOrderLine(
  ctx: Ctx2D,
  theme: Theme,
  o: { rect: Rect; y: number; side: 'buy' | 'sell'; text: string; cancelHit: { x: number; y: number; w: number; h: number } | null },
): { cancel: { x: number; y: number; w: number; h: number } } {
  const color = o.side === 'buy' ? theme.up : theme.down;
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 1;
  ctx.setLineDash([6, 4]);
  ctx.beginPath();
  ctx.moveTo(o.rect.x, crisp(o.y));
  ctx.lineTo(o.rect.x + o.rect.w, crisp(o.y));
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.font = theme.mono;
  const w = Math.ceil(ctx.measureText(o.text).width) + 14;
  const h = 18;
  const x = o.rect.x + o.rect.w - w - 22;
  ctx.fillStyle = theme.bg;
  ctx.fillRect(x, o.y - h / 2, w + 22, h);
  ctx.strokeRect(x + 0.5, o.y - h / 2 + 0.5, w + 21, h - 1);
  ctx.fillStyle = color;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(o.text, x + 7, o.y + 0.5);
  const cancel = { x: x + w + 2, y: o.y - h / 2, w: 20, h };
  ctx.strokeStyle = theme.textDim;
  ctx.beginPath();
  ctx.moveTo(cancel.x + 6, o.y - 4);
  ctx.lineTo(cancel.x + 14, o.y + 4);
  ctx.moveTo(cancel.x + 14, o.y - 4);
  ctx.lineTo(cancel.x + 6, o.y + 4);
  ctx.stroke();
  ctx.restore();
  return { cancel };
}

/** A fill marker: a small triangle under the candle for a buy, over it for a sell. */
export function drawFillMarker(ctx: Ctx2D, theme: Theme, o: { x: number; y: number; side: 'buy' | 'sell' }): void {
  const s = 6;
  ctx.fillStyle = o.side === 'buy' ? theme.up : theme.down;
  ctx.beginPath();
  if (o.side === 'buy') {
    ctx.moveTo(o.x, o.y + 4);
    ctx.lineTo(o.x - s, o.y + 4 + s * 1.6);
    ctx.lineTo(o.x + s, o.y + 4 + s * 1.6);
  } else {
    ctx.moveTo(o.x, o.y - 4);
    ctx.lineTo(o.x - s, o.y - 4 - s * 1.6);
    ctx.lineTo(o.x + s, o.y - 4 - s * 1.6);
  }
  ctx.closePath();
  ctx.fill();
}
