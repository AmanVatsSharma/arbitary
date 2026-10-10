import { bollinger, ema, macd, rsi, sma, volumeSma, vwap } from './indicators';

const c = (t: number, h: number, l: number, cl: number, v = 1) => ({ t, o: cl, h, l, c: cl, v });
const DAY = 86_400_000;

/** Every defined value in a series, with its index. */
const defined = (xs: number[]) => xs.map((v, i) => [i, v] as const).filter(([, v]) => Number.isFinite(v));

describe('sma', () => {
  it('averages the last N values, with gaps until there are N', () => {
    const r = sma([1, 2, 3, 4, 5], 3);
    expect(r.slice(0, 2).every(Number.isNaN)).toBe(true);
    expect(r.slice(2)).toEqual([2, 3, 4]);
  });

  it('is all gaps when there are fewer values than the period', () => {
    expect(sma([1, 2], 5).every(Number.isNaN)).toBe(true);
  });

  it('keeps the same length as its input and does not drift on long series', () => {
    const xs = Array.from({ length: 1000 }, (_, i) => 100 + (i % 7));
    const r = sma(xs, 20);
    expect(r).toHaveLength(1000);
    const last = xs.slice(-20).reduce((a, b) => a + b, 0) / 20;
    expect(r[999]).toBeCloseTo(last, 9);
  });
});

describe('ema', () => {
  it('starts from the average of the first N values, then weights the new value by 2/(N+1)', () => {
    // N=3, k=0.5. seed (1+2+3)/3 = 2; then 4*0.5 + 2*0.5 = 3; then 5*0.5 + 3*0.5 = 4
    const r = ema([1, 2, 3, 4, 5], 3);
    expect(r.slice(0, 2).every(Number.isNaN)).toBe(true);
    expect(r.slice(2)).toEqual([2, 3, 4]);
  });

  it('is flat for a flat series', () => {
    expect(ema([7, 7, 7, 7, 7, 7], 3).slice(2)).toEqual([7, 7, 7, 7]);
  });
});

describe('rsi (Wilder)', () => {
  it('is 100 for a series that only rises and 0 for one that only falls', () => {
    const up = rsi([1, 2, 3, 4, 5, 6, 7, 8], 3);
    const down = rsi([8, 7, 6, 5, 4, 3, 2, 1], 3);
    expect(defined(up).every(([, v]) => v === 100)).toBe(true);
    expect(defined(down).every(([, v]) => v === 0)).toBe(true);
  });

  it('matches a case worked by hand: period 2 on 1, 2, 1, 2', () => {
    // changes +1, -1, +1. First RSI (index 2): avg gain 0.5, avg loss 0.5, so 50.
    // Next: avg gain (0.5*1 + 1)/2 = 0.75, avg loss (0.5*1 + 0)/2 = 0.25, RS 3, RSI 100 - 100/4 = 75.
    const r = rsi([1, 2, 1, 2], 2);
    expect(r[0]).toBeNaN();
    expect(r[1]).toBeNaN();
    expect(r[2]).toBeCloseTo(50, 9);
    expect(r[3]).toBeCloseTo(75, 9);
  });

  it('stays between 0 and 100 on a noisy series', () => {
    const xs = Array.from({ length: 200 }, (_, i) => 100 + Math.sin(i / 3) * 10 + ((i * 7) % 5));
    for (const [, v] of defined(rsi(xs, 14))) {
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThanOrEqual(100);
    }
  });

  it('is 50 when nothing has moved at all', () => {
    expect(defined(rsi([5, 5, 5, 5, 5], 2)).every(([, v]) => v === 50)).toBe(true);
  });
});

describe('macd', () => {
  it('is the fast EMA minus the slow EMA, its signal line, and the gap between them', () => {
    // fast 2, slow 3, signal 2 on 1..6: ema2 = 1.5, 2.5, 3.5, 4.5, 5.5 (from index 1); ema3 = 2, 3, 4, 5 (from index 2).
    // macd = 0.5 from index 2; signal (EMA 2 of macd) seeds at index 3 with 0.5; histogram 0.
    const r = macd([1, 2, 3, 4, 5, 6], 2, 3, 2);
    expect(r.macd.slice(0, 2).every(Number.isNaN)).toBe(true);
    r.macd.slice(2).forEach((v) => expect(v).toBeCloseTo(0.5, 12));
    expect(r.signal[2]).toBeNaN();
    r.signal.slice(3).forEach((v) => expect(v).toBeCloseTo(0.5, 12));
    r.histogram.slice(3).forEach((v) => expect(v).toBeCloseTo(0, 12));
  });

  it('has the same length for all three lines', () => {
    const r = macd(Array.from({ length: 80 }, (_, i) => 100 + i), 12, 26, 9);
    expect(r.macd).toHaveLength(80);
    expect(r.signal).toHaveLength(80);
    expect(r.histogram).toHaveLength(80);
  });
});

describe('bollinger', () => {
  it('puts bands two population standard deviations around the average', () => {
    // N=3 on 1,2,3: mean 2, population std sqrt(2/3) = 0.8165, so 2 +- 1.633
    const r = bollinger([1, 2, 3, 4, 5], 3, 2);
    expect(r.mid[2]).toBe(2);
    expect(r.upper[2]).toBeCloseTo(2 + 2 * Math.sqrt(2 / 3), 9);
    expect(r.lower[2]).toBeCloseTo(2 - 2 * Math.sqrt(2 / 3), 9);
    expect(r.mid[0]).toBeNaN();
  });

  it('collapses to the average when the price does not move', () => {
    const r = bollinger([4, 4, 4, 4], 3, 2);
    expect(r.upper[3]).toBe(4);
    expect(r.lower[3]).toBe(4);
  });
});

describe('vwap', () => {
  it('weights the typical price by volume, cumulatively through the day', () => {
    // typical prices (h+l+c)/3: 10 and 20; volumes 1 and 3. vwap = 10, then (10*1 + 20*3) / 4 = 17.5
    const r = vwap([c(0, 12, 8, 10, 1), c(1000, 22, 18, 20, 3)]);
    expect(r[0]).toBe(10);
    expect(r[1]).toBeCloseTo(17.5, 9);
  });

  it('starts again at every UTC midnight', () => {
    const r = vwap([c(DAY - 1000, 12, 8, 10, 1), c(DAY, 22, 18, 20, 3)]);
    expect(r[1]).toBeCloseTo(20, 9); // the new day knows nothing about the old one
  });

  it('is a gap while no volume has traded yet', () => {
    expect(vwap([c(0, 5, 5, 5, 0)])[0]).toBeNaN();
  });
});

describe('volumeSma', () => {
  it('averages volume over N bars', () => {
    expect(volumeSma([c(1, 1, 1, 1, 10), c(2, 1, 1, 1, 20), c(3, 1, 1, 1, 30)], 2).slice(1)).toEqual([15, 25]);
  });
});
