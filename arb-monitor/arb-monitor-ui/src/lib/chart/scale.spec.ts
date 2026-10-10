import { makePriceScale, niceStep, niceTicks } from './scale';

describe('niceStep', () => {
  it.each([
    [10, 5, 2],
    [100, 5, 20],
    [7, 5, 2], // 7 / 5 = 1.4, rounded up to the next round step
    [0.5, 5, 0.1],
    [2500, 5, 500],
    [12, 6, 2],
    [1, 4, 0.25],
  ])('range %p in about %p steps is %p', (range, ticks, expected) => {
    expect(niceStep(range, ticks)).toBeCloseTo(expected, 12);
  });

  it('is never zero or negative, even for an empty range', () => {
    expect(niceStep(0, 5)).toBeGreaterThan(0);
    expect(niceStep(-3, 5)).toBeGreaterThan(0);
  });
});

describe('niceTicks', () => {
  it('lists round values inside the range, ascending', () => {
    expect(niceTicks(2490, 2510, 5)).toEqual([2490, 2495, 2500, 2505, 2510]);
  });

  it('starts at the first round value at or above the minimum', () => {
    expect(niceTicks(2491, 2509, 4)).toEqual([2495, 2500, 2505]);
  });

  it('copes with tiny prices and avoids binary-float noise in the values', () => {
    expect(niceTicks(0.0000121, 0.0000129, 4)).toEqual([0.0000122, 0.0000124, 0.0000126, 0.0000128]);
  });

  it('gives a single tick for a flat range instead of looping', () => {
    expect(niceTicks(5, 5, 5)).toEqual([5]);
  });

  it('gives nothing for a bad range', () => {
    expect(niceTicks(NaN, 5, 5)).toEqual([]);
    expect(niceTicks(10, 5, 5)).toEqual([]);
  });
});

describe('makePriceScale (linear)', () => {
  const s = makePriceScale({ min: 100, max: 200, top: 10, height: 400, log: false });

  it('maps the highest price to the top and the lowest to the bottom', () => {
    expect(s.toY(200)).toBe(10);
    expect(s.toY(100)).toBe(410);
    expect(s.toY(150)).toBe(210);
  });

  it('maps back again', () => {
    expect(s.toPrice(210)).toBeCloseTo(150, 9);
    expect(s.toPrice(s.toY(123.456))).toBeCloseTo(123.456, 9);
  });

  it('extends beyond the range instead of clamping', () => {
    expect(s.toY(250)).toBe(-190);
  });
});

describe('makePriceScale (log)', () => {
  const s = makePriceScale({ min: 100, max: 10000, top: 0, height: 400, log: true });

  it('puts equal percentage moves at equal distances', () => {
    expect(s.toY(10000)).toBeCloseTo(0, 9);
    expect(s.toY(100)).toBeCloseTo(400, 9);
    expect(s.toY(1000)).toBeCloseTo(200, 9); // a 10x move is half the range
    expect(s.toY(200) - s.toY(400)).toBeCloseTo(s.toY(2000) - s.toY(4000), 9);
  });

  it('maps back again', () => {
    expect(s.toPrice(s.toY(1234))).toBeCloseTo(1234, 6);
  });

  it('falls back to a linear scale when the range reaches zero or below, which has no logarithm', () => {
    const bad = makePriceScale({ min: 0, max: 100, top: 0, height: 100, log: true });
    expect(bad.log).toBe(false);
    expect(bad.toY(50)).toBe(50);
  });
});

describe('makePriceScale (flat range)', () => {
  it('does not divide by zero when min equals max', () => {
    const s = makePriceScale({ min: 5, max: 5, top: 0, height: 100, log: false });
    expect(Number.isFinite(s.toY(5))).toBe(true);
    expect(Number.isFinite(s.toPrice(50))).toBe(true);
  });
});
