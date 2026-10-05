import { runFollowStudy } from './follow-study';
import type { TickSeries } from './tick';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function jumpPath(seed: number, durationMs: number, meanGapMs = 200, scaleBps = 1.5) {
  const r = rng(seed);
  const times: number[] = [0];
  const mids: number[] = [86_000];
  let t = 0;
  while (t < durationMs) {
    t += -Math.log(1 - r()) * meanGapMs;
    const u = r() - 0.5;
    const stepBps = -scaleBps * Math.sign(u) * Math.log(1 - 2 * Math.abs(u));
    times.push(t);
    mids.push(mids[mids.length - 1] * Math.exp(stepBps / 1e4));
  }
  return { times, mids };
}

const END = 1_000_000_000_000;
const WINDOW_SEC = 300;
const START = END - WINDOW_SEC * 1000;

function venue(path: { times: number[]; mids: number[] }, delayMs = 0, spreadBps = 0): TickSeries {
  const n = path.times.length;
  const t = new Float64Array(n);
  const bid = new Float64Array(n);
  const ask = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    t[i] = START + path.times[i] + delayMs;
    bid[i] = path.mids[i] * (1 - spreadBps / 2e4);
    ask[i] = path.mids[i] * (1 + spreadBps / 2e4);
  }
  return { t, bid, ask };
}

const base = { thresholdBps: 2, triggerWindowMs: 300, latencyMs: 50, holdMs: 1000, feeBpsPerSide: 0 };
const run = (leader: TickSeries, follower: TickSeries, p: Partial<typeof base> = {}) =>
  runFollowStudy({ endMs: END, windowSec: WINDOW_SEC, leader, follower, params: { ...base, ...p } });

describe('runFollowStudy', () => {
  const path = jumpPath(7, WINDOW_SEC * 1000);

  it('finds a positive gross edge when the follower copies the leader 200 ms late', () => {
    const r = run(venue(path), venue(path, 200));
    expect(r.stats.detected).toBeGreaterThan(20);
    expect(r.stats.traded).toBeGreaterThan(10);
    expect(r.stats.meanGrossBps!).toBeGreaterThan(0.3);
    expect(r.stats.winRateGross!).toBeGreaterThan(0.6);
    expect(r.stats.medianResponseMs!).toBeGreaterThanOrEqual(150);
    expect(r.stats.medianResponseMs!).toBeLessThanOrEqual(250);
  });

  it('finds nothing to follow when the follower already moved with the leader', () => {
    const r = run(venue(path), venue(path, 0));
    expect(r.stats.detected).toBeGreaterThan(20);
    expect(r.stats.caughtUp).toBeGreaterThan(r.stats.traded);
    expect(r.stats.traded).toBeLessThanOrEqual(Math.ceil(r.stats.detected * 0.1));
  });

  it('turns the same edge negative once taker fees are charged on both sides', () => {
    const free = run(venue(path), venue(path, 200));
    const costly = run(venue(path), venue(path, 200), { feeBpsPerSide: 10 });
    expect(costly.stats.traded).toBe(free.stats.traded);
    expect(costly.stats.meanNetBps!).toBeCloseTo(free.stats.meanGrossBps! - 20, 6);
    expect(costly.stats.winRateNet).toBe(0);
    expect(costly.stats.breakEvenFeeBpsPerSide!).toBeCloseTo(free.stats.meanGrossBps! / 2, 6);
    expect(costly.stats.totalNetBps!).toBeLessThan(0);
  });

  it('charges the bid-ask spread: entering at the ask and leaving at the bid costs the spread', () => {
    const tight = run(venue(path), venue(path, 200, 0));
    const wide = run(venue(path), venue(path, 200, 5));
    expect(tight.stats.meanGrossBps! - wide.stats.meanGrossBps!).toBeGreaterThan(4.5);
    expect(tight.stats.meanGrossBps! - wide.stats.meanGrossBps!).toBeLessThan(5.5);
  });

  it('detects nothing when the threshold is far above any move', () => {
    const r = run(venue(path), venue(path, 200), { thresholdBps: 500 });
    expect(r.stats.detected).toBe(0);
    expect(r.stats.meanGrossBps).toBeNull();
    expect(r.events).toEqual([]);
    expect(r.histogram).toEqual([]);
  });

  it('never opens a position before the previous one has been closed', () => {
    const r = run(venue(path), venue(path, 200), { holdMs: 2000, latencyMs: 100 });
    const gaps = r.events.slice(1).map((e, i) => e.t - r.events[i].t);
    expect(Math.min(...gaps)).toBeGreaterThanOrEqual(2100);
  });

  it('leaves out events whose exit would fall after the data ends', () => {
    const r = run(venue(path), venue(path, 200), { holdMs: 3000 });
    const last = r.events[r.events.length - 1];
    expect(last.t).toBeLessThanOrEqual(END - 3000 - 50);
  });

  it('records the follower as having no data instead of inventing a result', () => {
    const empty: TickSeries = { t: new Float64Array(0), bid: new Float64Array(0), ask: new Float64Array(0) };
    const r = run(venue(path), empty);
    expect(r.stats.traded).toBe(0);
    expect(r.stats.noData).toBe(r.stats.detected);
    expect(r.events.every((e) => e.outcome === 'no-data' && e.grossBps === null)).toBe(true);
  });

  it('reports the edge by holding time, so the best horizon is visible', () => {
    const r = run(venue(path), venue(path, 200));
    expect(r.decay.map((d) => d.holdMs)).toEqual([100, 250, 500, 1000, 2000, 5000]);
    const at = (ms: number) => r.decay.find((d) => d.holdMs === ms)!;
    expect(at(1000).meanGrossBps!).toBeGreaterThan(at(100).meanGrossBps!); // the follower needs time to catch up
    expect(at(1000).n).toBeGreaterThan(10);
  });

  it('bins the net result per traded event and the counts add up', () => {
    const r = run(venue(path), venue(path, 200), { feeBpsPerSide: 1 });
    const total = r.histogram.reduce((s, b) => s + b.count, 0);
    expect(total).toBe(r.stats.traded);
    expect(r.histogram.every((b) => b.toBps > b.fromBps)).toBe(true);
  });

  it('labels each event with its direction and size of the leader move', () => {
    const r = run(venue(path), venue(path, 200));
    for (const e of r.events) {
      expect(Math.abs(e.leaderMoveBps)).toBeGreaterThanOrEqual(2);
      expect(e.direction).toBe(e.leaderMoveBps > 0 ? 'up' : 'down');
    }
  });
});
