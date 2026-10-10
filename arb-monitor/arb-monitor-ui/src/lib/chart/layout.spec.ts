import { computeLayout, PRICE_AXIS_WIDTH, TIME_AXIS_HEIGHT } from './layout';

describe('computeLayout', () => {
  it('gives the whole plot to the main chart when there are no panes', () => {
    const l = computeLayout({ width: 1000, height: 500, panes: [], showVolume: false });
    expect(l.plotW).toBe(1000 - PRICE_AXIS_WIDTH);
    expect(l.main).toEqual({ x: 0, y: 0, w: l.plotW, h: 500 - TIME_AXIS_HEIGHT });
    expect(l.volume).toBeNull();
    expect(l.panes).toEqual([]);
    expect(l.timeAxis).toEqual({ x: 0, y: 500 - TIME_AXIS_HEIGHT, w: l.plotW, h: TIME_AXIS_HEIGHT });
    expect(l.priceAxis).toEqual({ x: l.plotW, y: 0, w: PRICE_AXIS_WIDTH, h: 500 - TIME_AXIS_HEIGHT });
  });

  it('puts volume inside the bottom of the main chart, never taking height from it', () => {
    const l = computeLayout({ width: 1000, height: 500, panes: [], showVolume: true });
    expect(l.volume).not.toBeNull();
    expect(l.volume!.y + l.volume!.h).toBe(l.main.y + l.main.h);
    expect(l.volume!.h).toBeGreaterThan(0);
    expect(l.volume!.h).toBeLessThan(l.main.h / 2);
    expect(l.volume!.w).toBe(l.main.w);
  });

  it('stacks indicator panes under the main chart, each with its own height', () => {
    const l = computeLayout({ width: 1000, height: 700, panes: ['rsi', 'macd'], showVolume: true });
    expect(l.panes.map((p) => p.id)).toEqual(['rsi', 'macd']);
    expect(l.panes[0].y).toBe(l.main.y + l.main.h);
    expect(l.panes[1].y).toBe(l.panes[0].y + l.panes[0].h);
    expect(l.panes[1].y + l.panes[1].h).toBe(700 - TIME_AXIS_HEIGHT);
    expect(l.panes.every((p) => p.h >= 70 && p.w === l.plotW)).toBe(true);
  });

  it('keeps the main chart at least 40% of the height however many panes there are', () => {
    const l = computeLayout({ width: 1000, height: 400, panes: ['rsi', 'macd'], showVolume: false });
    expect(l.main.h).toBeGreaterThanOrEqual(400 * 0.4 - 1);
    expect(l.panes[1].y + l.panes[1].h).toBe(400 - TIME_AXIS_HEIGHT);
  });

  it('never returns a negative size, even for a tiny canvas', () => {
    const l = computeLayout({ width: 10, height: 10, panes: ['rsi'], showVolume: true });
    expect(l.plotW).toBeGreaterThanOrEqual(0);
    expect(l.main.h).toBeGreaterThanOrEqual(0);
    for (const p of l.panes) expect(p.h).toBeGreaterThanOrEqual(0);
  });
});
