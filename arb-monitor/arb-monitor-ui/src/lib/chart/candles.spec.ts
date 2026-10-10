import { countdownMs, mergeLatest, prependOlder, toHeikinAshi, windowStats } from './candles';

const c = (t: number, o: number, h: number, l: number, cl: number, v = 1) => ({ t, o, h, l, c: cl, v });

describe('mergeLatest', () => {
  const existing = [c(100, 1, 2, 1, 2), c(200, 2, 3, 2, 3), c(300, 3, 4, 3, 4)];

  it('replaces the newest candle when the exchange sends it again (it is still forming)', () => {
    const merged = mergeLatest(existing, [c(300, 3, 5, 3, 4.5, 9)]);
    expect(merged).toHaveLength(3);
    expect(merged[2]).toEqual(c(300, 3, 5, 3, 4.5, 9));
  });

  it('appends candles that opened after the last one', () => {
    const merged = mergeLatest(existing, [c(300, 3, 4, 3, 4), c(400, 4, 5, 4, 5)]);
    expect(merged.map((x) => x.t)).toEqual([100, 200, 300, 400]);
  });

  it('corrects an earlier candle that the exchange revised, without reordering', () => {
    const merged = mergeLatest(existing, [c(200, 2, 3.5, 2, 3)]);
    expect(merged.map((x) => x.t)).toEqual([100, 200, 300]);
    expect(merged[1].h).toBe(3.5);
  });

  it('ignores a candle older than anything held, instead of inserting a hole', () => {
    expect(mergeLatest(existing, [c(50, 1, 1, 1, 1)])).toEqual(existing);
  });

  it('starts from nothing', () => {
    expect(mergeLatest([], [c(100, 1, 2, 1, 2), c(200, 2, 3, 2, 3)]).map((x) => x.t)).toEqual([100, 200]);
  });

  it('does not change the arrays it was given', () => {
    const before = JSON.stringify(existing);
    mergeLatest(existing, [c(300, 3, 5, 3, 4.5)]);
    expect(JSON.stringify(existing)).toBe(before);
  });
});

describe('prependOlder', () => {
  const existing = [c(300, 3, 4, 3, 4), c(400, 4, 5, 4, 5)];

  it('puts older candles in front, in order', () => {
    expect(prependOlder(existing, [c(100, 1, 2, 1, 2), c(200, 2, 3, 2, 3)]).map((x) => x.t)).toEqual([100, 200, 300, 400]);
  });

  it('drops anything that overlaps what is already held', () => {
    expect(prependOlder(existing, [c(200, 2, 3, 2, 3), c(300, 9, 9, 9, 9), c(400, 9, 9, 9, 9)]).map((x) => x.t)).toEqual([200, 300, 400]);
    expect(prependOlder(existing, [c(300, 9, 9, 9, 9)])).toEqual(existing);
  });

  it('keeps the older batch sorted even if it arrives unsorted', () => {
    expect(prependOlder(existing, [c(200, 2, 3, 2, 3), c(100, 1, 2, 1, 2)]).map((x) => x.t)).toEqual([100, 200, 300, 400]);
  });
});

describe('toHeikinAshi', () => {
  it('smooths candles with the standard formulas', () => {
    const ha = toHeikinAshi([c(1, 10, 14, 8, 12), c(2, 12, 16, 11, 15)]);
    // first: close (10+14+8+12)/4 = 11, open (10+12)/2 = 11
    expect(ha[0]).toEqual({ t: 1, o: 11, h: 14, l: 8, c: 11, v: 1 });
    // second: close (12+16+11+15)/4 = 13.5, open (11+11)/2 = 11, high max(16,11,13.5)=16, low min(11,11,13.5)=11
    expect(ha[1]).toEqual({ t: 2, o: 11, h: 16, l: 11, c: 13.5, v: 1 });
  });

  it('keeps time and volume, and is empty for no candles', () => {
    expect(toHeikinAshi([c(7, 1, 1, 1, 1, 42)])[0]).toMatchObject({ t: 7, v: 42 });
    expect(toHeikinAshi([])).toEqual([]);
  });
});

describe('windowStats', () => {
  const hour = 3_600_000;
  const series = [
    c(0, 100, 110, 95, 105, 10),
    c(hour, 105, 120, 100, 118, 20),
    c(2 * hour, 118, 119, 90, 92, 30),
    c(3 * hour, 92, 100, 91, 99, 40),
  ];

  it('summarises the candles from a time onward: open, high, low, close, volume and the change', () => {
    const s = windowStats(series, hour, hour);
    expect(s).toMatchObject({ open: 105, high: 120, low: 90, close: 99, volume: 90, count: 3 });
    expect(s!.change).toBeCloseTo(-6, 9);
    expect(s!.changePct).toBeCloseTo((-6 / 105) * 100, 9);
  });

  it('counts a candle that was already running at that time', () => {
    const s = windowStats(series, hour + 1_000, hour); // inside the second candle
    expect(s!.open).toBe(105);
    expect(s!.count).toBe(3);
  });

  it('is null when no candle is in the window', () => {
    expect(windowStats(series, 100 * hour, hour)).toBeNull();
    expect(windowStats([], 0, hour)).toBeNull();
  });
});

describe('countdownMs', () => {
  it('is the time left until the running candle closes', () => {
    expect(countdownMs(900_000, 900_000, 1_200_000)).toBe(600_000);
  });

  it('is zero once the candle should have closed (a late poll, not a negative time)', () => {
    expect(countdownMs(900_000, 900_000, 5_000_000)).toBe(0);
  });
});
