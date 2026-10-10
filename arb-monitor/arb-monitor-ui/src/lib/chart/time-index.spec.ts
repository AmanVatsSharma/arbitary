import { barContaining, indexOfTime, timeAtIndex } from './time-index';

const STEP = 900_000;
const candles = [0, 1, 2, 3, 4].map((i) => ({ t: 1_000_000 + i * STEP, o: 1, h: 1, l: 1, c: 1, v: 1 }));

describe('indexOfTime', () => {
  it('is the bar number for a time that is exactly a candle open', () => {
    expect(indexOfTime(candles, 1_000_000, STEP)).toBe(0);
    expect(indexOfTime(candles, 1_000_000 + 3 * STEP, STEP)).toBe(3);
  });

  it('is a fraction for a time inside a candle', () => {
    expect(indexOfTime(candles, 1_000_000 + 2.5 * STEP, STEP)).toBeCloseTo(2.5, 12);
  });

  it('runs on past the newest candle, so something drawn in the future has a place', () => {
    expect(indexOfTime(candles, 1_000_000 + 7 * STEP, STEP)).toBeCloseTo(7, 12);
  });

  it('runs back before the oldest candle', () => {
    expect(indexOfTime(candles, 1_000_000 - 2 * STEP, STEP)).toBeCloseTo(-2, 12);
  });

  it('is 0 for no candles', () => {
    expect(indexOfTime([], 5, STEP)).toBe(0);
  });
});

describe('timeAtIndex', () => {
  it('undoes indexOfTime, inside the data and beyond both ends', () => {
    for (const t of [1_000_000, 1_000_000 + 2.5 * STEP, 1_000_000 + 9 * STEP, 1_000_000 - 3 * STEP]) {
      expect(timeAtIndex(candles, indexOfTime(candles, t, STEP), STEP)).toBeCloseTo(t, 3);
    }
  });

  it('gives round candle times for whole numbers', () => {
    expect(timeAtIndex(candles, 2, STEP)).toBe(1_000_000 + 2 * STEP);
    expect(timeAtIndex(candles, 6, STEP)).toBe(1_000_000 + 6 * STEP);
  });
});

describe('barContaining', () => {
  it('finds the candle that was running at a time', () => {
    expect(barContaining(candles, 1_000_000 + 2 * STEP + 5, STEP)).toBe(2);
    expect(barContaining(candles, 1_000_000, STEP)).toBe(0);
    expect(barContaining(candles, 1_000_000 + 5 * STEP - 1, STEP)).toBe(4);
  });

  it('is -1 for a time before the first candle or after the last one closed', () => {
    expect(barContaining(candles, 999_999, STEP)).toBe(-1);
    expect(barContaining(candles, 1_000_000 + 5 * STEP, STEP)).toBe(-1);
    expect(barContaining([], 5, STEP)).toBe(-1);
  });
});
