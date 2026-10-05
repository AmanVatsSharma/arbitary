import { extentOf, lerpColor, linePath, nearestIndex, niceScale, scaleLinear, textOn } from './chart-math';

describe('niceScale', () => {
  it('rounds the domain out to clean tick values', () => {
    const s = niceScale(0.13, 9.4, 5);
    expect(s.min).toBeLessThanOrEqual(0.13);
    expect(s.max).toBeGreaterThanOrEqual(9.4);
    expect(s.ticks[0]).toBe(s.min);
    expect(s.ticks[s.ticks.length - 1]).toBe(s.max);
    const step = s.ticks[1] - s.ticks[0];
    expect([1, 2, 2.5, 5]).toContain(Math.round((step / 10 ** Math.floor(Math.log10(step))) * 10) / 10);
  });

  it('includes zero when asked, so a baseline is always visible', () => {
    const s = niceScale(3, 8, 5, { includeZero: true });
    expect(s.min).toBe(0);
    expect(s.ticks).toContain(0);
  });

  it('handles negative ranges and symmetric ranges', () => {
    const s = niceScale(-4.2, 3.1, 5);
    expect(s.ticks).toContain(0);
    expect(s.min).toBeLessThanOrEqual(-4.2);
    expect(s.max).toBeGreaterThanOrEqual(3.1);
  });

  it('never returns an empty or degenerate scale for flat data', () => {
    const s = niceScale(5, 5, 5);
    expect(s.max).toBeGreaterThan(s.min);
    expect(s.ticks.length).toBeGreaterThanOrEqual(2);
  });

  it('does not waste a large share of the axis on empty space', () => {
    // The data spans 70. A fixed 5-tick choice would use steps of 20 and a 100-wide axis.
    const s = niceScale(-4, 66, 5);
    expect(s.min).toBeLessThanOrEqual(-4);
    expect(s.max).toBeGreaterThanOrEqual(66);
    expect(s.max - s.min).toBeLessThanOrEqual(80);
  });

  it('still lands on clean steps when it tightens the axis', () => {
    const s = niceScale(-4, 66, 5);
    const step = s.ticks[1] - s.ticks[0];
    const unit = step / 10 ** Math.floor(Math.log10(step));
    expect([1, 2, 2.5, 5]).toContain(Math.round(unit * 10) / 10);
  });

  it('keeps tick values free of floating-point noise', () => {
    const s = niceScale(0, 1, 10);
    for (const t of s.ticks) expect(String(t).length).toBeLessThanOrEqual(5);
  });
});

describe('scaleLinear', () => {
  it('maps the domain onto the range and back', () => {
    const s = scaleLinear(0, 10, 100, 300);
    expect(s(0)).toBe(100);
    expect(s(10)).toBe(300);
    expect(s(5)).toBe(200);
    expect(s.invert(250)).toBe(7.5);
  });
  it('supports an inverted range (y axes grow upward)', () => {
    const s = scaleLinear(0, 1, 200, 0);
    expect(s(0)).toBe(200);
    expect(s(1)).toBe(0);
  });
  it('does not divide by zero on a flat domain', () => {
    expect(Number.isFinite(scaleLinear(3, 3, 0, 100)(3))).toBe(true);
  });
});

describe('extentOf', () => {
  it('finds the min and max across series and skips nulls', () => {
    expect(extentOf([[1, null, 3], [-2, 5]])).toEqual([-2, 5]);
  });
  it('returns null when there is nothing to measure', () => {
    expect(extentOf([[null, null], []])).toBeNull();
  });
});

describe('linePath', () => {
  it('draws one continuous segment', () => {
    expect(linePath([0, 10, 20], [5, 6, 7], (x) => x, (y) => y)).toBe('M0,5L10,6L20,7');
  });
  it('lifts the pen across a gap instead of drawing through missing data', () => {
    const d = linePath([0, 10, 20, 30], [1, null, 3, 4], (x) => x, (y) => y);
    expect(d).toBe('M0,1M20,3L30,4');
  });
  it('returns an empty path when there is nothing to draw', () => {
    expect(linePath([0, 1], [null, null], (x) => x, (y) => y)).toBe('');
  });
  it('rounds coordinates so the SVG stays small', () => {
    expect(linePath([0, 1], [0.123456, 0.987654], (x) => x, (y) => y)).toBe('M0,0.12L1,0.99');
  });
});

describe('nearestIndex', () => {
  const xs = [0, 100, 200, 300, 400];
  it('finds the closest position, for the crosshair to snap to', () => {
    expect(nearestIndex(xs, 140)).toBe(1);
    expect(nearestIndex(xs, 160)).toBe(2);
    expect(nearestIndex(xs, 150)).toBe(1); // ties go to the earlier point
  });
  it('clamps outside the range', () => {
    expect(nearestIndex(xs, -50)).toBe(0);
    expect(nearestIndex(xs, 9999)).toBe(4);
  });
  it('copes with an empty list', () => {
    expect(nearestIndex([], 5)).toBe(-1);
  });
});

describe('colour helpers', () => {
  it('interpolates between two hex colours', () => {
    expect(lerpColor('#000000', '#ffffff', 0)).toBe('#000000');
    expect(lerpColor('#000000', '#ffffff', 1)).toBe('#ffffff');
    expect(lerpColor('#000000', '#ffffff', 0.5)).toBe('#808080');
    expect(lerpColor('#102030', '#102030', 0.7)).toBe('#102030');
  });
  it('clamps the interpolation factor', () => {
    expect(lerpColor('#000000', '#ffffff', 5)).toBe('#ffffff');
    expect(lerpColor('#000000', '#ffffff', -5)).toBe('#000000');
  });
  it('picks dark text on light fills and light text on dark fills', () => {
    expect(textOn('#ffffff')).toBe('dark');
    expect(textOn('#6da7ec')).toBe('dark');
    expect(textOn('#0d366b')).toBe('light');
    expect(textOn('#000000')).toBe('light');
  });
});
