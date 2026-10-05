import { buildChartSeries, chartBinMs } from './chart-series';
import type { TickSeries } from './tick';

const END = 1_000_000;
const flat = (t0: number, mid: number, spreadBps = 0): TickSeries => ({
  t: Float64Array.of(t0),
  bid: Float64Array.of(mid * (1 - spreadBps / 2e4)),
  ask: Float64Array.of(mid * (1 + spreadBps / 2e4)),
});
const base = { symbol: 'BTCUSDT', endMs: END, windowSec: 10, targetPoints: 100 };

describe('chartBinMs', () => {
  it('picks a fine bin for a short scope and a coarse one for a long window, in multiples of 25 ms', () => {
    expect(chartBinMs(20, 400)).toBe(50);
    expect(chartBinMs(60, 600)).toBe(100);
    expect(chartBinMs(300, 600)).toBe(500);
    expect(chartBinMs(900, 600)).toBe(1500);
    expect(chartBinMs(1, 1000)).toBe(25); // never finer than 25 ms
  });
});

describe('buildChartSeries', () => {
  it('returns aligned arrays, one value per time step, for each venue with data', () => {
    const r = buildChartSeries({ binance: flat(END - 20_000, 100), okx: flat(END - 20_000, 100.01) }, base);
    expect(r.binMs).toBe(100);
    expect(r.t).toHaveLength(100);
    expect(Object.keys(r.venues).sort()).toEqual(['binance', 'okx']);
    for (const v of Object.values(r.venues)) {
      expect(v!.rebasedBps).toHaveLength(100);
      expect(v!.deviationBps).toHaveLength(100);
      expect(v!.spreadBps).toHaveLength(100);
    }
    expect(r.t[1] - r.t[0]).toBe(100);
  });

  it('rebases every venue to one common starting level, so a persistent price gap shows', () => {
    const r = buildChartSeries({ binance: flat(END - 20_000, 100), okx: flat(END - 20_000, 100.01) }, base);
    const a = r.venues.binance!.rebasedBps[50]!;
    const b = r.venues.okx!.rebasedBps[50]!;
    expect(a).toBeCloseTo(-0.5, 1); // 100 vs the 100.005 average
    expect(b).toBeCloseTo(0.5, 1);
    expect(b - a).toBeCloseTo(1, 1); // the 1 bp gap between the venues
  });

  it('measures deviation from the average of the venues at the same instant', () => {
    const r = buildChartSeries({ binance: flat(END - 20_000, 100), okx: flat(END - 20_000, 100.01) }, base);
    expect(r.venues.binance!.deviationBps[50]!).toBeCloseTo(-0.5, 1);
    expect(r.venues.okx!.deviationBps[50]!).toBeCloseTo(0.5, 1);
  });

  it('leaves null where a venue has no price yet, and no deviation where only one venue is known', () => {
    const lateOkx: TickSeries = flat(END - 5_000, 100.01);
    const r = buildChartSeries({ binance: flat(END - 20_000, 100), okx: lateOkx }, base);
    expect(r.venues.okx!.rebasedBps[10]).toBeNull();
    expect(r.venues.binance!.deviationBps[10]).toBeNull(); // only Binance known at that moment
    expect(r.venues.binance!.rebasedBps[10]).not.toBeNull();
    expect(r.venues.okx!.deviationBps[80]).not.toBeNull();
  });

  it('reports the bid-ask spread in basis points', () => {
    const r = buildChartSeries({ binance: flat(END - 20_000, 100, 2), okx: flat(END - 20_000, 100, 0.5) }, base);
    expect(r.venues.binance!.spreadBps[50]!).toBeCloseTo(2, 2);
    expect(r.venues.okx!.spreadBps[50]!).toBeCloseTo(0.5, 2);
  });

  it('omits venues with no ticks and survives having none at all', () => {
    const empty: TickSeries = { t: new Float64Array(0), bid: new Float64Array(0), ask: new Float64Array(0) };
    const r = buildChartSeries({ binance: flat(END - 20_000, 100), mexc: empty }, base);
    expect(Object.keys(r.venues)).toEqual(['binance']);
    const none = buildChartSeries({}, base);
    expect(none.venues).toEqual({});
    expect(none.t.length).toBe(100);
  });

  it('keeps the payload small by rounding to three decimals', () => {
    const r = buildChartSeries({ binance: flat(END - 20_000, 100.123456789), okx: flat(END - 20_000, 100) }, base);
    const s = JSON.stringify(r.venues.binance!.rebasedBps[50]);
    expect(s.length).toBeLessThanOrEqual(8);
  });
});
