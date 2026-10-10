import {
  distanceToSegment,
  drawingsStorageKey,
  FIB_RATIOS,
  fibLevels,
  hitDrawing,
  measure,
  moveDrawing,
  moveHandle,
  needsSecondPoint,
  newDrawing,
  parseDrawings,
  serializeDrawings,
  type Drawing,
} from './drawings';

/** Test projection: time in seconds is x, and price counts down from 500 as y. */
const project = (a: { t: number; p: number }) => ({ x: a.t / 1000, y: 500 - a.p });
const plot = { w: 800, h: 500 };

const trend = newDrawing('trend', 'd1', { t: 100_000, p: 100 }, { t: 300_000, p: 200 });

describe('newDrawing and needsSecondPoint', () => {
  it('knows which tools need two clicks', () => {
    expect(['trend', 'rect', 'fib', 'measure'].every((k) => needsSecondPoint(k as Drawing['kind']))).toBe(true);
    expect(['hline', 'vline'].some((k) => needsSecondPoint(k as Drawing['kind']))).toBe(false);
  });

  it('uses the first point twice for a one-click tool', () => {
    const h = newDrawing('hline', 'h', { t: 5, p: 50 });
    expect(h.b).toEqual(h.a);
  });
});

describe('fibLevels', () => {
  it('has the usual retracement ratios', () => {
    expect(FIB_RATIOS).toEqual([0, 0.236, 0.382, 0.5, 0.618, 0.786, 1]);
  });

  it('puts 0 at the end of the move and 1 back at its start (an up move retraces down)', () => {
    const levels = fibLevels({ t: 1, p: 100 }, { t: 2, p: 200 });
    expect(levels[0]).toEqual({ ratio: 0, price: 200 });
    expect(levels.find((l) => l.ratio === 0.5)!.price).toBe(150);
    expect(levels[levels.length - 1]).toEqual({ ratio: 1, price: 100 });
    expect(levels.find((l) => l.ratio === 0.618)!.price).toBeCloseTo(200 - 61.8, 9);
  });

  it('works for a down move too', () => {
    const levels = fibLevels({ t: 1, p: 200 }, { t: 2, p: 100 });
    expect(levels[0].price).toBe(100);
    expect(levels[levels.length - 1].price).toBe(200);
  });
});

describe('measure', () => {
  it('reports the price change, the percentage, the bars and the time', () => {
    const m = measure({ t: 0, p: 100 }, { t: 4 * 900_000, p: 110 }, 900_000);
    expect(m).toEqual({ dPrice: 10, dPct: 10, bars: 4, ms: 3_600_000 });
  });

  it('is negative for a fall and for going backwards in time', () => {
    const m = measure({ t: 900_000, p: 200 }, { t: 0, p: 150 }, 900_000);
    expect(m.dPrice).toBe(-50);
    expect(m.dPct).toBe(-25);
    expect(m.bars).toBe(-1);
  });
});

describe('distanceToSegment', () => {
  it('is the perpendicular distance inside the segment and the distance to the nearer end beyond it', () => {
    expect(distanceToSegment(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(distanceToSegment(-4, 3, 0, 0, 10, 0)).toBe(5);
    expect(distanceToSegment(14, 3, 0, 0, 10, 0)).toBe(5);
  });

  it('copes with a segment of no length', () => {
    expect(distanceToSegment(3, 4, 0, 0, 0, 0)).toBe(5);
  });
});

describe('hitDrawing', () => {
  it('grabs a trend line by its end handles or its body', () => {
    // projected: a = (100, 400), b = (300, 300)
    expect(hitDrawing(trend, 101, 401, project, plot)).toEqual({ part: 'a' });
    expect(hitDrawing(trend, 299, 301, project, plot)).toEqual({ part: 'b' });
    expect(hitDrawing(trend, 200, 350, project, plot)).toEqual({ part: 'body' });
    expect(hitDrawing(trend, 200, 450, project, plot)).toBeNull();
  });

  it('grabs a horizontal line anywhere along its height and a vertical one anywhere along its time', () => {
    const h = newDrawing('hline', 'h', { t: 100_000, p: 150 }); // y = 350
    expect(hitDrawing(h, 700, 352, project, plot)).toEqual({ part: 'body' });
    expect(hitDrawing(h, 700, 400, project, plot)).toBeNull();
    const v = newDrawing('vline', 'v', { t: 250_000, p: 150 }); // x = 250
    expect(hitDrawing(v, 252, 20, project, plot)).toEqual({ part: 'body' });
    expect(hitDrawing(v, 400, 20, project, plot)).toBeNull();
  });

  it('grabs a rectangle or measure box anywhere inside it, and by its corners', () => {
    const r = newDrawing('rect', 'r', { t: 100_000, p: 100 }, { t: 300_000, p: 200 }); // x 100..300, y 300..400
    expect(hitDrawing(r, 200, 350, project, plot)).toEqual({ part: 'body' });
    expect(hitDrawing(r, 100, 400, project, plot)).toEqual({ part: 'a' });
    expect(hitDrawing(r, 500, 350, project, plot)).toBeNull();
  });

  it('grabs a Fibonacci tool on any of its levels', () => {
    const f = newDrawing('fib', 'f', { t: 100_000, p: 100 }, { t: 300_000, p: 200 });
    const yHalf = project({ t: 0, p: 150 }).y; // 350
    expect(hitDrawing(f, 200, yHalf + 2, project, plot)).toEqual({ part: 'body' });
    expect(hitDrawing(f, 200, 100, project, plot)).toBeNull();
  });

  it('prefers a handle to the body when both are in reach', () => {
    expect(hitDrawing(trend, 104, 398, project, plot)).toEqual({ part: 'a' });
  });
});

describe('moving', () => {
  it('moves both points together', () => {
    const m = moveDrawing(trend, 50_000, -10);
    expect(m.a).toEqual({ t: 150_000, p: 90 });
    expect(m.b).toEqual({ t: 350_000, p: 190 });
    expect(trend.a).toEqual({ t: 100_000, p: 100 }); // the original is untouched
  });

  it('moves one handle', () => {
    const m = moveHandle(trend, 'b', { t: 400_000, p: 250 });
    expect(m.b).toEqual({ t: 400_000, p: 250 });
    expect(m.a).toEqual(trend.a);
  });

  it('moves the single point of a one-click tool whichever handle is meant', () => {
    const h = newDrawing('hline', 'h', { t: 1, p: 150 });
    expect(moveHandle(h, 'a', { t: 9, p: 170 }).a.p).toBe(170);
    expect(moveHandle(h, 'a', { t: 9, p: 170 }).b.p).toBe(170);
  });
});

describe('storage', () => {
  it('has one storage key per exchange and symbol', () => {
    expect(drawingsStorageKey('okx', 'ETHUSDT')).toBe('arb.drawings.v1:okx:ETHUSDT');
  });

  it('round-trips a list', () => {
    const list = [trend, newDrawing('hline', 'h', { t: 1_700_000_000_000, p: 2500 })];
    expect(parseDrawings(serializeDrawings(list))).toEqual(list);
  });

  it('survives whatever the browser holds: nothing, broken JSON, the wrong shape', () => {
    expect(parseDrawings(null)).toEqual([]);
    expect(parseDrawings('')).toEqual([]);
    expect(parseDrawings('{broken')).toEqual([]);
    expect(parseDrawings('{"a":1}')).toEqual([]);
  });

  it('drops invalid drawings, duplicates and anything past the cap', () => {
    const raw = JSON.stringify([
      { id: 'ok', kind: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } },
      { id: 'ok', kind: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } },
      { id: 'badkind', kind: 'sparkles', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } },
      { id: 'nan', kind: 'trend', a: { t: 'x', p: 1 }, b: { t: 2, p: 2 } },
      { id: 'neg', kind: 'hline', a: { t: 1, p: -5 }, b: { t: 1, p: -5 } },
      { kind: 'trend', a: { t: 1, p: 1 }, b: { t: 2, p: 2 } },
      null,
    ]);
    expect(parseDrawings(raw).map((d) => d.id)).toEqual(['ok']);
    const many = JSON.stringify(Array.from({ length: 150 }, (_, i) => ({ id: `d${i}`, kind: 'hline', a: { t: 1, p: 1 }, b: { t: 1, p: 1 } })));
    expect(parseDrawings(many)).toHaveLength(100);
  });
});
