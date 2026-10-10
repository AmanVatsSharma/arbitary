import {
  autoRange,
  BAR_SPACING,
  barAtX,
  clampViewport,
  fitLatest,
  indexAtX,
  panBy,
  visibleRange,
  xOfIndex,
  zoomAt,
} from './viewport';

const W = 600;
const vp = { barSpacing: 10, rightIndex: 99 };

describe('horizontal mapping', () => {
  it('puts the last bar against the right edge when the right index is the last bar', () => {
    expect(xOfIndex(vp, W, 99)).toBe(595);
    expect(xOfIndex(vp, W, 98)).toBe(585);
    expect(xOfIndex(vp, W, 39)).toBe(-5);
  });

  it('maps a pixel back to the bar whose centre it is nearest', () => {
    expect(indexAtX(vp, W, 595)).toBe(99);
    expect(indexAtX(vp, W, 585)).toBe(98);
    expect(barAtX(vp, W, 588, 100)).toBe(98);
    expect(barAtX(vp, W, 5000, 100)).toBe(99); // clamped to the data
    expect(barAtX(vp, W, -5000, 100)).toBe(0);
  });

  it('shows white space to the right of the last bar when the right index is beyond it', () => {
    const padded = { barSpacing: 10, rightIndex: 109 };
    expect(xOfIndex(padded, W, 99)).toBe(495);
  });
});

describe('visibleRange', () => {
  it('lists the first and last bar that touch the view', () => {
    expect(visibleRange(vp, W, 100)).toEqual({ from: 39, to: 99 });
  });

  it('is limited to the data', () => {
    expect(visibleRange({ barSpacing: 10, rightIndex: 20 }, W, 100)).toEqual({ from: 0, to: 20 });
  });

  it('is null when no bar is in view', () => {
    expect(visibleRange({ barSpacing: 10, rightIndex: 400 }, W, 100)).toBeNull();
    expect(visibleRange(vp, W, 0)).toBeNull();
  });
});

describe('zoomAt', () => {
  it('keeps the bar under the pointer where it is', () => {
    const anchor = 300;
    const before = indexAtX(vp, W, anchor);
    const zoomed = zoomAt(vp, 1.5, anchor, W);
    expect(zoomed.barSpacing).toBeCloseTo(15, 9);
    expect(xOfIndex(zoomed, W, before)).toBeCloseTo(anchor, 9);
  });

  it('zooms out as well, and a zoom out then in comes back to where it started', () => {
    const out = zoomAt(vp, 0.5, 200, W);
    expect(out.barSpacing).toBeCloseTo(5, 9);
    const back = zoomAt(out, 2, 200, W);
    expect(back.barSpacing).toBeCloseTo(vp.barSpacing, 9);
    expect(back.rightIndex).toBeCloseTo(vp.rightIndex, 9);
  });

  it('stops at the smallest and largest bar width', () => {
    expect(zoomAt(vp, 0.0001, 300, W).barSpacing).toBe(BAR_SPACING.min);
    expect(zoomAt(vp, 1000, 300, W).barSpacing).toBe(BAR_SPACING.max);
  });
});

describe('panBy', () => {
  it('dragging right shows earlier bars, dragging left shows later ones', () => {
    expect(panBy(vp, 50).rightIndex).toBeCloseTo(94, 9);
    expect(panBy(vp, -30).rightIndex).toBeCloseTo(102, 9);
  });

  it('does not change the zoom', () => {
    expect(panBy(vp, 123).barSpacing).toBe(10);
  });
});

describe('clampViewport', () => {
  it('lets the chart scroll into the future by part of the screen, but not beyond', () => {
    const r = clampViewport({ barSpacing: 10, rightIndex: 5000 }, W, 100);
    expect(r.rightIndex).toBeLessThanOrEqual(99 + Math.floor((W / 10) * 0.6));
    expect(r.rightIndex).toBeGreaterThan(99);
  });

  it('keeps a few bars on screen when scrolled far into the past', () => {
    const r = clampViewport({ barSpacing: 10, rightIndex: -500 }, W, 100);
    expect(r.rightIndex).toBeGreaterThanOrEqual(0);
    expect(visibleRange(r, W, 100)).not.toBeNull();
  });

  it('leaves a sensible viewport alone', () => {
    expect(clampViewport(vp, W, 100)).toEqual(vp);
  });

  it('copes with no data', () => {
    expect(Number.isFinite(clampViewport(vp, W, 0).rightIndex)).toBe(true);
  });
});

describe('fitLatest', () => {
  it('shows the newest bars with a little room on the right', () => {
    const f = fitLatest(100);
    expect(f.barSpacing).toBe(BAR_SPACING.default);
    expect(f.rightIndex).toBe(99 + 8);
  });

  it('accepts a zoom', () => {
    expect(fitLatest(10, 20).barSpacing).toBe(20);
  });
});

describe('autoRange', () => {
  const candles = [
    { t: 1, o: 10, h: 12, l: 9, c: 11, v: 1 },
    { t: 2, o: 11, h: 15, l: 10, c: 14, v: 1 },
    { t: 3, o: 14, h: 14, l: 8, c: 9, v: 1 },
    { t: 4, o: 9, h: 30, l: 1, c: 5, v: 1 },
  ];

  it('spans the highs and lows of the visible bars, with padding', () => {
    const r = autoRange(candles, 0, 2);
    expect(r).not.toBeNull();
    // 8 to 15 is a span of 7; 8% padding is 0.56 each side
    expect(r!.min).toBeCloseTo(8 - 0.56, 9);
    expect(r!.max).toBeCloseTo(15 + 0.56, 9);
  });

  it('ignores bars outside the visible range', () => {
    const r = autoRange(candles, 0, 1);
    expect(r!.max).toBeLessThan(20);
  });

  it('includes overlay values such as a Bollinger band, skipping gaps', () => {
    const band = [NaN, NaN, 20, 3];
    const r = autoRange(candles, 0, 3, [band]);
    expect(r!.max).toBeGreaterThanOrEqual(30);
    expect(r!.min).toBeLessThanOrEqual(1);
    const narrow = autoRange(candles, 0, 2, [band]);
    expect(narrow!.max).toBeGreaterThanOrEqual(20);
  });

  it('gives a usable range for a flat market', () => {
    const flat = [{ t: 1, o: 5, h: 5, l: 5, c: 5, v: 0 }];
    const r = autoRange(flat, 0, 0);
    expect(r!.max).toBeGreaterThan(r!.min);
  });

  it('is null when there is nothing to range over', () => {
    expect(autoRange([], 0, 0)).toBeNull();
    expect(autoRange(candles, 5, 9)).toBeNull();
  });
});
