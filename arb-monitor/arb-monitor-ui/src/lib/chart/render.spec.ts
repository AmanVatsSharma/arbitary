import type { ChartCandle } from '@arb-monitor/shared-types';
import { newDrawing } from './drawings';
import { makePriceScale } from './scale';
import {
  drawCandles,
  drawDrawing,
  drawLastPriceLine,
  drawLineSeries,
  drawTag,
  drawVolume,
  type Ctx2D,
  type Geometry,
  type Theme,
} from './render';

type Call = [string, ...unknown[]];

/** A canvas context that only records what it was asked to do, with the paint colours in force at each fill or stroke. */
function recorder() {
  const calls: Call[] = [];
  const ctx = {
    fillStyle: '' as string | object,
    strokeStyle: '' as string | object,
    lineWidth: 1,
    font: '',
    textAlign: 'start',
    textBaseline: 'alphabetic',
    globalAlpha: 1,
    save: () => calls.push(['save']),
    restore: () => calls.push(['restore']),
    beginPath: () => calls.push(['beginPath']),
    closePath: () => calls.push(['closePath']),
    moveTo: (x: number, y: number) => calls.push(['moveTo', x, y]),
    lineTo: (x: number, y: number) => calls.push(['lineTo', x, y]),
    rect: (x: number, y: number, w: number, h: number) => calls.push(['rect', x, y, w, h]),
    arc: (x: number, y: number, r: number) => calls.push(['arc', x, y, r]),
    clip: () => calls.push(['clip']),
    stroke: () => calls.push(['stroke', ctx.strokeStyle]),
    fill: () => calls.push(['fill', ctx.fillStyle]),
    fillRect: (x: number, y: number, w: number, h: number) => calls.push(['fillRect', x, y, w, h, ctx.fillStyle]),
    strokeRect: (x: number, y: number, w: number, h: number) => calls.push(['strokeRect', x, y, w, h, ctx.strokeStyle]),
    fillText: (text: string, x: number, y: number) => calls.push(['fillText', text, x, y]),
    setLineDash: (d: number[]) => calls.push(['setLineDash', d]),
    measureText: (text: string) => ({ width: text.length * 6 }),
  };
  return { ctx: ctx as unknown as Ctx2D, calls };
}

const theme: Theme = {
  bg: '#000', panel: '#111', grid: '#222', border: '#333', text: '#fff', textDim: '#999', axisBg: '#101010',
  up: 'UP', down: 'DOWN', accent: 'ACCENT', warn: 'WARN', crosshair: '#888',
  series: ['S0', 'S1', 'S2', 'S3', 'S4', 'S5'], font: '11px sans-serif', mono: '11px monospace',
};

const candle = (t: number, o: number, h: number, l: number, c: number, v = 10): ChartCandle => ({ t, o, h, l, c, v });
const rect = { x: 0, y: 0, w: 500, h: 200 };

/** Ten bars of 10px, the last at the right edge; price 0..100 over 200px (so 1 unit is 2px, higher is up). */
function geometry(n: number, from = 0, to = n - 1): Geometry {
  return {
    rect,
    vp: { barSpacing: 10, rightIndex: n - 1 },
    from,
    to,
    scale: makePriceScale({ min: 0, max: 100, top: 0, height: 200, log: false }),
  };
}

const countOf = (calls: Call[], op: string) => calls.filter((c) => c[0] === op).length;

describe('drawCandles', () => {
  const candles = [candle(1, 10, 20, 5, 15), candle(2, 15, 18, 8, 9), candle(3, 9, 30, 9, 30)];

  it('draws one body per visible candle, in the up colour for a rise and the down colour for a fall', () => {
    const { ctx, calls } = recorder();
    drawCandles(ctx, theme, candles, geometry(3), 'candles');
    expect(countOf(calls, 'rect')).toBe(3);
    const fills = calls.filter((c) => c[0] === 'fill').map((c) => c[1]);
    expect(fills).toContain('UP');
    expect(fills).toContain('DOWN');
  });

  it('draws a wick from the high to the low of each candle', () => {
    const { ctx, calls } = recorder();
    drawCandles(ctx, theme, [candle(1, 10, 20, 5, 15)], geometry(1), 'candles');
    // price 20 is y 160 and price 5 is y 190 on this scale
    const lines = calls.filter((c) => c[0] === 'moveTo' || c[0] === 'lineTo');
    expect(lines.map((c) => c[2])).toEqual([160, 190]);
  });

  it('draws only the candles it is asked to (the visible range)', () => {
    const { ctx, calls } = recorder();
    drawCandles(ctx, theme, candles, geometry(3, 1, 2), 'candles');
    expect(countOf(calls, 'rect')).toBe(2);
  });

  it('gives a candle that did not move a visible body of at least one pixel', () => {
    const { ctx, calls } = recorder();
    drawCandles(ctx, theme, [candle(1, 50, 50, 50, 50)], geometry(1), 'candles');
    const r = calls.find((c) => c[0] === 'rect')!;
    expect(r[4] as number).toBeGreaterThanOrEqual(1);
  });

  it('draws OHLC bars as a stem with a tick for the open and one for the close', () => {
    const { ctx, calls } = recorder();
    drawCandles(ctx, theme, [candle(1, 10, 20, 5, 15)], geometry(1), 'bars');
    expect(countOf(calls, 'rect')).toBe(0);
    expect(countOf(calls, 'moveTo')).toBe(3);
  });
});

describe('drawLineSeries', () => {
  it('breaks the line at a gap instead of joining across it', () => {
    const { ctx, calls } = recorder();
    drawLineSeries(ctx, 'S1', [10, 20, NaN, 40, 50], geometry(5), 1.5);
    expect(countOf(calls, 'moveTo')).toBe(2); // one run before the gap, one after
    expect(countOf(calls, 'lineTo')).toBe(2);
  });

  it('draws nothing for a series with no values in range', () => {
    const { ctx, calls } = recorder();
    drawLineSeries(ctx, 'S1', [NaN, NaN, NaN], geometry(3), 1.5);
    expect(countOf(calls, 'stroke')).toBe(0);
  });
});

describe('drawVolume', () => {
  it('scales the bars to the busiest visible candle and colours them by direction', () => {
    const { ctx, calls } = recorder();
    const candles = [candle(1, 10, 11, 9, 11, 50), candle(2, 11, 12, 9, 10, 100)];
    drawVolume(ctx, theme, candles, { ...geometry(2), rect: { x: 0, y: 150, w: 500, h: 50 } });
    const bars = calls.filter((c) => c[0] === 'fillRect');
    expect(bars).toHaveLength(2);
    expect(bars[1][4]).toBe(50); // the busiest candle fills the pane
    expect(bars[0][4]).toBe(25); // half the volume, half the height
    expect(bars[0][5]).toBe('UP');
    expect(bars[1][5]).toBe('DOWN');
  });
});

describe('drawTag', () => {
  it('draws a filled label with its text', () => {
    const { ctx, calls } = recorder();
    drawTag(ctx, theme, { x: 500, y: 100, w: 68, h: 18, text: '2,496.50', bg: 'TAGBG', fg: 'TAGFG' });
    expect(calls.some((c) => c[0] === 'fillRect' && c[5] === 'TAGBG')).toBe(true);
    expect(calls.find((c) => c[0] === 'fillText')![1]).toBe('2,496.50');
  });
});

describe('drawLastPriceLine', () => {
  it('draws a dashed line across the plot at the price and a tag on the axis', () => {
    const { ctx, calls } = recorder();
    drawLastPriceLine(ctx, theme, { rect, axis: { x: 500, y: 0, w: 68, h: 200 }, scale: geometry(1).scale, price: 50, color: 'UP', label: '50.00', sub: '04:12' });
    expect(calls.some((c) => c[0] === 'setLineDash' && (c[1] as number[]).length > 0)).toBe(true);
    const line = calls.filter((c) => c[0] === 'moveTo' || c[0] === 'lineTo');
    expect(line.every((c) => c[2] === 100.5 || c[2] === 100)).toBe(true); // y of price 50
    const texts = calls.filter((c) => c[0] === 'fillText').map((c) => c[1]);
    expect(texts).toEqual(['50.00', '04:12']);
  });

  it('clears the axis under the countdown first, so a tick label beneath it cannot show through', () => {
    const { ctx, calls } = recorder();
    drawLastPriceLine(ctx, theme, { rect, axis: { x: 500, y: 0, w: 68, h: 200 }, scale: geometry(1).scale, price: 50, color: 'UP', label: '50.00', sub: '04:12' });
    const countdownAt = calls.findIndex((c) => c[0] === 'fillText' && c[1] === '04:12');
    const cleared = calls.slice(0, countdownAt).filter((c) => c[0] === 'fillRect' && c[5] === theme.axisBg);
    expect(cleared).toHaveLength(1);
    const [, x, y, w, h] = cleared[0] as number[];
    const textY = calls[countdownAt][3] as number;
    expect(x).toBe(501); // starts after the axis border line at x = 500, which stays
    expect(x + w).toBeGreaterThanOrEqual(568);
    expect(y).toBeLessThanOrEqual(textY - 6); // covers the glyphs, which sit around the baseline given
    expect(y + h).toBeGreaterThanOrEqual(textY + 4);
  });

  it('draws no countdown patch when there is no countdown', () => {
    const { ctx, calls } = recorder();
    drawLastPriceLine(ctx, theme, { rect, axis: { x: 500, y: 0, w: 68, h: 200 }, scale: geometry(1).scale, price: 50, color: 'UP', label: '50.00' });
    expect(calls.filter((c) => c[0] === 'fillRect' && c[5] === theme.axisBg)).toHaveLength(0);
  });
});

describe('drawDrawing measure', () => {
  const project = (a: { t: number; p: number }) => ({ x: a.t, y: 200 - a.p * 2 });

  it('puts both label lines above the box, none on its top edge', () => {
    const d = newDrawing('measure', 'm', { t: 100, p: 20 }, { t: 300, p: 60 });
    const { ctx, calls } = recorder();
    drawDrawing(ctx, theme, d, { project, rect, selected: false, intervalMs: 900_000 });
    const boxTop = 200 - 60 * 2;
    const labelYs = calls.filter((c) => c[0] === 'fillText').map((c) => c[3] as number);
    expect(labelYs).toHaveLength(2);
    expect(labelYs.every((y) => y < boxTop - 4)).toBe(true);
  });
});

describe('drawDrawing', () => {
  const project = (a: { t: number; p: number }) => ({ x: a.t, y: 200 - a.p * 2 });

  it('draws a trend line between its two points, with handles only when selected', () => {
    const d = newDrawing('trend', 'd', { t: 50, p: 10 }, { t: 250, p: 60 });
    const plain = recorder();
    drawDrawing(plain.ctx, theme, d, { project, rect, selected: false, intervalMs: 900_000 });
    expect(countOf(plain.calls, 'arc')).toBe(0);
    const sel = recorder();
    drawDrawing(sel.ctx, theme, d, { project, rect, selected: true, intervalMs: 900_000 });
    expect(countOf(sel.calls, 'arc')).toBe(2);
  });

  it('draws a Fibonacci tool with its seven levels labelled', () => {
    const d = newDrawing('fib', 'f', { t: 50, p: 10 }, { t: 250, p: 60 });
    const { ctx, calls } = recorder();
    drawDrawing(ctx, theme, d, { project, rect, selected: false, intervalMs: 900_000 });
    const labels = calls.filter((c) => c[0] === 'fillText').map((c) => String(c[1]));
    expect(labels).toHaveLength(7);
    expect(labels.some((l) => l.includes('0.618'))).toBe(true);
  });

  it('labels a measurement with the change, the percentage and the bars', () => {
    const d = newDrawing('measure', 'm', { t: 50, p: 50 }, { t: 250, p: 60 });
    const { ctx, calls } = recorder();
    drawDrawing(ctx, theme, d, { project, rect, selected: false, intervalMs: 100 });
    const text = calls.filter((c) => c[0] === 'fillText').map((c) => String(c[1])).join(' ');
    expect(text).toContain('+10');
    expect(text).toContain('20.00%');
    expect(text).toContain('2 bars');
  });

  it('clips every drawing to the plot, so nothing spills onto the axes', () => {
    const { ctx, calls } = recorder();
    drawDrawing(ctx, theme, newDrawing('hline', 'h', { t: 1, p: 30 }), { project, rect, selected: false, intervalMs: 900_000 });
    expect(countOf(calls, 'clip')).toBe(1);
    expect(countOf(calls, 'save')).toBe(countOf(calls, 'restore'));
  });
});
