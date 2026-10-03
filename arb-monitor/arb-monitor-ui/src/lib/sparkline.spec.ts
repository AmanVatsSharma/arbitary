import { buildSpark, latencyToSpark } from './sparkline';

const pts = (...vs: number[]) => vs.map((v, i) => ({ t: i, v }));

describe('buildSpark', () => {
  it('draws nothing for fewer than two points', () => {
    expect(buildSpark([], 100, 30)).toEqual({ segments: [], dots: [], outages: [], last: null });
    expect(buildSpark(pts(5), 100, 30).segments).toEqual([]);
  });

  it('draws one segment for continuous data, higher values nearer the top', () => {
    const s = buildSpark(pts(10, 20, 30), 100, 30);
    expect(s.segments).toHaveLength(1);
    expect(s.outages).toEqual([]);
    expect(s.last).toMatchObject({ x: 100 });
    const first = buildSpark(pts(10, 20, 30), 100, 30).segments[0];
    // y of the lowest value is larger (lower on screen) than y of the highest.
    const ys = first.match(/,(\d+(\.\d+)?)/g)!.map((m) => Number(m.slice(1)));
    expect(ys[0]).toBeGreaterThan(ys[2]);
  });

  it('keeps every y inside the drawing area', () => {
    const s = buildSpark(pts(1, 1000, 500, 3), 100, 30);
    const ys = s.segments[0].match(/,(\d+(\.\d+)?)/g)!.map((m) => Number(m.slice(1)));
    for (const y of ys) {
      expect(y).toBeGreaterThanOrEqual(0);
      expect(y).toBeLessThanOrEqual(30);
    }
  });

  it('splits the line at an outage and records where it happened', () => {
    const s = buildSpark(pts(1, 2, NaN, 3, 4), 80, 30);
    expect(s.segments).toHaveLength(2);
    expect(s.outages).toEqual([40]);
  });

  it('shows a lone reading between two outages as a dot, not a line', () => {
    const s = buildSpark(pts(1, 2, NaN, 3, NaN, 4, 5), 120, 30);
    expect(s.segments).toHaveLength(2);
    expect(s.dots).toHaveLength(1);
  });

  it('handles perfectly flat data without producing NaN coordinates', () => {
    const s = buildSpark(pts(7, 7, 7), 100, 30);
    expect(s.segments[0]).not.toContain('NaN');
  });

  it('has no last point when the final reading was an outage', () => {
    expect(buildSpark(pts(1, 2, NaN), 100, 30).last).toBeNull();
  });

  it('records only outages when nothing is finite', () => {
    const s = buildSpark(pts(NaN, NaN, NaN), 100, 30);
    expect(s.segments).toEqual([]);
    expect(s.outages).toHaveLength(3);
  });
});

describe('latencyToSpark', () => {
  it('turns a failed probe (-1) into an outage instead of a fast reading', () => {
    const out = latencyToSpark([
      { t: 1, ms: 40 },
      { t: 2, ms: -1 },
      { t: 3, ms: 55 },
    ]);
    expect(out[0].v).toBe(40);
    expect(Number.isNaN(out[1].v)).toBe(true);
    expect(out[2].v).toBe(55);
  });

  it('returns an empty list for no history', () => {
    expect(latencyToSpark(undefined)).toEqual([]);
  });
});
