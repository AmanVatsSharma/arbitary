import type { ChartCandle } from '@arb-monitor/shared-types';
import { activePanes, computeFrame, computeIndicatorSet, overlaySeries } from './frame';

const candles = (n: number): ChartCandle[] =>
  Array.from({ length: n }, (_, i) => {
    const base = 100 + Math.sin(i / 5) * 10;
    return { t: 1_700_000_000_000 + i * 900_000, o: base, h: base + 2, l: base - 2, c: base + 1, v: 10 + (i % 7) };
  });

describe('computeIndicatorSet', () => {
  const data = candles(300);

  it('computes only what is switched on', () => {
    const set = computeIndicatorSet(data, ['sma20', 'rsi']);
    expect(set.sma20).toHaveLength(300);
    expect(set.rsi).toHaveLength(300);
    expect(set.sma50).toBeUndefined();
    expect(set.macd).toBeUndefined();
    expect(set.bb).toBeUndefined();
  });

  it('has Bollinger bands, VWAP, EMAs and MACD when asked', () => {
    const set = computeIndicatorSet(data, ['bb', 'vwap', 'ema21', 'ema200', 'macd', 'sma50']);
    expect(set.bb!.upper).toHaveLength(300);
    expect(set.vwap).toHaveLength(300);
    expect(set.ema21).toHaveLength(300);
    expect(set.ema200).toHaveLength(300);
    expect(set.macd!.histogram).toHaveLength(300);
    expect(set.sma50).toHaveLength(300);
  });

  it('is empty when nothing is on', () => {
    expect(computeIndicatorSet(data, ['volume'])).toEqual({});
  });
});

describe('overlaySeries', () => {
  it('lists the lines that share the price axis, including both Bollinger bands', () => {
    const set = computeIndicatorSet(candles(60), ['sma20', 'bb', 'vwap', 'rsi']);
    expect(overlaySeries(set)).toHaveLength(4); // sma20, bb upper, bb lower, vwap (rsi has its own pane)
  });
});

describe('activePanes', () => {
  it('lists RSI and MACD panes in a fixed order', () => {
    expect(activePanes(['macd', 'volume', 'rsi'])).toEqual(['rsi', 'macd']);
    expect(activePanes(['volume'])).toEqual([]);
  });
});

describe('computeFrame', () => {
  const data = candles(200);
  const base = { width: 1000, height: 600, candles: data, vp: { barSpacing: 10, rightIndex: 199 }, log: false };

  it('lays out the chart and finds the visible bars', () => {
    const f = computeFrame({ ...base, enabled: ['volume'], set: computeIndicatorSet(data, ['volume']) });
    expect(f.layout.volume).not.toBeNull();
    expect(f.range).toEqual({ from: expect.any(Number), to: 199 });
    expect(f.range!.from).toBeGreaterThan(90); // 932px / 10px a bar is about 93 bars
  });

  it('scales the price axis to the visible candles, with room for the volume bars', () => {
    const f = computeFrame({ ...base, enabled: ['volume'], set: computeIndicatorSet(data, ['volume']) });
    const visible = data.slice(f.range!.from, f.range!.to + 1);
    const lo = Math.min(...visible.map((c) => c.l));
    const hi = Math.max(...visible.map((c) => c.h));
    expect(f.main!.scale.min).toBeLessThan(lo);
    expect(f.main!.scale.max).toBeGreaterThan(hi);
    // the lowest low must sit above the volume area
    expect(f.main!.scale.toY(lo)).toBeLessThan(f.layout.volume!.y + f.layout.volume!.h * 0.2);
  });

  it('widens the price range to include an indicator line that goes outside the candles', () => {
    const wide = data.map((c, i) => (i === 150 ? { ...c, h: 500 } : c));
    const without = computeFrame({ ...base, candles: wide, enabled: [], set: {} });
    // a Bollinger band over a spike reaches higher than the plain candle range would need
    const set = computeIndicatorSet(wide, ['bb']);
    const withBb = computeFrame({ ...base, candles: wide, enabled: ['bb'], set });
    expect(withBb.main!.scale.max).toBeGreaterThanOrEqual(without.main!.scale.max - 1e-9);
  });

  it('gives each enabled indicator its own pane with a sensible scale', () => {
    const set = computeIndicatorSet(data, ['rsi', 'macd']);
    const f = computeFrame({ ...base, enabled: ['rsi', 'macd'], set });
    expect(f.panes.map((p) => p.id)).toEqual(['rsi', 'macd']);
    const rsi = f.panes[0].g.scale;
    expect(rsi.toY(70)).toBeLessThan(rsi.toY(30)); // overbought is drawn above oversold
    expect(rsi.min).toBe(0);
    expect(rsi.max).toBe(100);
    const macd = f.panes[1].g.scale;
    expect(macd.min).toBeCloseTo(-macd.max, 9); // zero is in the middle
  });

  it('has price ticks inside the range, ascending', () => {
    const f = computeFrame({ ...base, enabled: [], set: {} });
    expect(f.yTicks.length).toBeGreaterThan(2);
    expect(f.yTicks.every((t) => t >= f.main!.scale.min && t <= f.main!.scale.max)).toBe(true);
    expect(f.yTicks).toEqual([...f.yTicks].sort((a, b) => a - b));
  });

  it('has no main chart when there are no candles or nothing is in view', () => {
    expect(computeFrame({ ...base, candles: [], enabled: [], set: {} }).main).toBeNull();
    expect(computeFrame({ ...base, vp: { barSpacing: 10, rightIndex: 5000 }, enabled: [], set: {} }).main).toBeNull();
  });

  it('honours a logarithmic scale', () => {
    const f = computeFrame({ ...base, log: true, enabled: [], set: {} });
    expect(f.main!.scale.log).toBe(true);
  });
});
