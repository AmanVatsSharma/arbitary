import { TickStore } from './tick-store';

const tick = (t: number, bid: number, ask: number, venue: 'binance' | 'okx' = 'binance') => ({ venue, t, bid, ask });

describe('TickStore', () => {
  it('returns ticks in time order, including the last tick before the window as its starting state', () => {
    const s = new TickStore(100);
    s.push(tick(100, 10, 11));
    s.push(tick(200, 10.5, 11.5));
    s.push(tick(300, 11, 12));
    const r = s.since('binance', 250);
    expect(Array.from(r.t)).toEqual([200, 300]); // 200 is the state in force at 250
    expect(Array.from(r.bid)).toEqual([10.5, 11]);
  });

  it('has no leading tick when the window starts before any data', () => {
    const s = new TickStore(100);
    s.push(tick(100, 10, 11));
    expect(Array.from(s.since('binance', 0).t)).toEqual([100]);
  });

  it('keeps only price changes, so size-only updates do not fill the buffer', () => {
    const s = new TickStore(100);
    expect(s.push(tick(1, 10, 11))).toBe(true);
    expect(s.push(tick(2, 10, 11))).toBe(false);
    expect(s.push(tick(3, 10, 11.5))).toBe(true);
    expect(s.count('binance')).toBe(2);
  });

  it('overwrites the oldest ticks at capacity and still answers in order across the wrap', () => {
    const s = new TickStore(4);
    for (let i = 1; i <= 7; i++) s.push(tick(i * 10, i, i + 0.5));
    expect(s.count('binance')).toBe(4);
    const r = s.since('binance', 0);
    expect(Array.from(r.t)).toEqual([40, 50, 60, 70]);
    expect(Array.from(r.bid)).toEqual([4, 5, 6, 7]);
    expect(Array.from(s.since('binance', 55).t)).toEqual([50, 60, 70]);
  });

  it('keeps venues separate', () => {
    const s = new TickStore(10);
    s.push(tick(1, 1, 2, 'binance'));
    s.push(tick(2, 5, 6, 'okx'));
    expect(Array.from(s.since('okx', 0).bid)).toEqual([5]);
    expect(s.latest('binance')?.bid).toBe(1);
    expect(s.latest('mexc')).toBeNull();
  });

  it('ignores unusable quotes instead of poisoning the series', () => {
    const s = new TickStore(10);
    expect(s.push(tick(1, NaN, 2))).toBe(false);
    expect(s.push(tick(2, 0, 2))).toBe(false);
    expect(s.push(tick(3, 5, 4))).toBe(false); // crossed book
    expect(s.count('binance')).toBe(0);
  });

  it('ignores a tick stamped earlier than the latest stored one', () => {
    const s = new TickStore(10);
    s.push(tick(100, 1, 2));
    expect(s.push(tick(50, 3, 4))).toBe(false);
    expect(Array.from(s.since('binance', 0).t)).toEqual([100]);
  });

  it('reports the oldest stored time, so callers know how much history exists', () => {
    const s = new TickStore(10);
    expect(s.oldestT('binance')).toBeNull();
    s.push(tick(100, 1, 2));
    s.push(tick(200, 2, 3));
    expect(s.oldestT('binance')).toBe(100);
  });

  it('counts the ticks in a window without copying them', () => {
    const s = new TickStore(10);
    for (let i = 1; i <= 5; i++) s.push(tick(i * 100, i, i + 1));
    expect(s.countSince('binance', 0)).toBe(5);
    expect(s.countSince('binance', 250)).toBe(3);
    expect(s.countSince('binance', 10_000)).toBe(0);
    expect(s.countSince('okx', 0)).toBe(0);
  });
});
