import type { ExchangeType } from '@arb-monitor/shared-types';
import type { PairLeadLag } from '@arb-monitor/shared-types';
import { analyseVenues, bpsReturns, buildLeaderboard, buildVerdict, estimateDelays, gridFor, resampleMid } from './leadlag';
import type { TickSeries } from './tick';

/** Deterministic PRNG so the statistical tests are repeatable. */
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

/** A jumpy mid-price path: exponential gaps between moves, Laplace-sized steps in basis points. */
function jumpPath(seed: number, durationMs: number, meanGapMs = 120, scaleBps = 0.5) {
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

/** The same path as a venue's tick series, arriving `delayMs` later. */
function venue(path: { times: number[]; mids: number[] }, delayMs = 0, spreadBps = 0.1): TickSeries {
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

const opts = { endMs: END, windowSec: WINDOW_SEC, binMs: 100 };

describe('resampleMid and bpsReturns', () => {
  it('carries the last quote forward and leaves NaN before the first tick', () => {
    const s: TickSeries = { t: Float64Array.of(1000, 1250), bid: Float64Array.of(99, 109), ask: Float64Array.of(101, 111) };
    const grid = { startMs: 900, binMs: 100, bins: 6 }; // 900,1000,1100,1200,1300,1400
    const m = Array.from(resampleMid(s, grid, 60_000));
    expect(Number.isNaN(m[0])).toBe(true);
    expect(m.slice(1, 4)).toEqual([100, 100, 100]);
    expect(m.slice(4)).toEqual([110, 110]);
  });

  it('drops a quote that is older than the stale limit', () => {
    const s: TickSeries = { t: Float64Array.of(0), bid: Float64Array.of(99), ask: Float64Array.of(101) };
    const m = resampleMid(s, { startMs: 0, binMs: 100, bins: 5 }, 250);
    expect(Array.from(m).map((x) => (Number.isNaN(x) ? 'nan' : x))).toEqual([100, 100, 100, 'nan', 'nan']);
  });

  it('turns mids into basis-point returns and propagates gaps', () => {
    const r = Array.from(bpsReturns(Float64Array.of(100, 100.01, NaN, 100.02, 100.02)));
    expect(Number.isNaN(r[0])).toBe(true);
    expect(r[1]).toBeCloseTo(1, 3);
    expect(Number.isNaN(r[2])).toBe(true);
    expect(Number.isNaN(r[3])).toBe(true);
    expect(r[4]).toBe(0);
  });

  it('builds a grid that ends at the requested time', () => {
    const g = gridFor(10_000, 5, 100);
    expect(g).toEqual({ startMs: 5_000, binMs: 100, bins: 50 });
  });
});

describe('analyseVenues: recovers a known lead', () => {
  const path = jumpPath(1, WINDOW_SEC * 1000);

  it('finds a venue that lags by exactly 300 ms', () => {
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 300) }, opts);
    const p = r.pairs.find((x) => x.a === 'binance' && x.b === 'okx')!;
    expect(p.relation).toBe('a-leads');
    expect(p.lagMs!).toBeGreaterThan(270);
    expect(p.lagMs!).toBeLessThan(330);
    expect(p.confidence).toBe('high');
    expect(p.peakCorr!).toBeGreaterThan(p.zeroLagCorr! + 0.3);
    expect(r.verdict.kind).toBe('leader');
    expect(r.verdict.leader).toBe('binance');
    expect(r.verdict.followers[0].venue).toBe('okx');
  });

  it('interpolates between bins for a delay that is not a multiple of the bin (250 ms)', () => {
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 250) }, opts);
    const p = r.pairs[0];
    expect(p.lagMs!).toBeGreaterThan(200);
    expect(p.lagMs!).toBeLessThan(300);
  });

  it('reports the opposite sign when the other venue is the leader', () => {
    const r = analyseVenues({ binance: venue(path, 300), okx: venue(path) }, opts);
    const p = r.pairs[0];
    expect(p.relation).toBe('b-leads');
    expect(p.lagMs!).toBeLessThan(-270);
    expect(r.verdict.leader).toBe('okx');
  });

  it('says "simultaneous" when two venues move together within the timing resolution', () => {
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 0) }, opts);
    expect(r.pairs[0].relation).toBe('simultaneous');
    expect(r.verdict.kind).toBe('simultaneous');
    expect(r.verdict.leader).toBeNull();
  });

  it('ranks three venues by how early they are', () => {
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 100), kucoin: venue(path, 400) }, opts);
    expect(r.leaderboard.map((e) => e.venue)).toEqual(['binance', 'okx', 'kucoin']);
    const byVenue = Object.fromEntries(r.leaderboard.map((e) => [e.venue, e]));
    expect(byVenue.binance.leadMs!).toBeGreaterThan(150);
    expect(byVenue.kucoin.leadMs!).toBeLessThan(-150);
    expect(r.verdict.leader).toBe('binance');
    expect(r.verdict.followers.map((f) => f.venue).sort()).toEqual(['kucoin', 'okx']);
  });

  it('names two venues as joint leaders when they move together and both lead the rest', () => {
    const r = analyseVenues(
      { binance: venue(path), okx: venue(path, 0), kucoin: venue(path, 100), mexc: venue(path, 300) },
      opts,
    );
    expect(r.verdict.kind).toBe('leader');
    expect(r.verdict.leaders).toEqual(['binance', 'okx']);
    expect(r.verdict.leader).toBeNull(); // no single leader
    expect(r.verdict.headline).toBe('Binance and OKX move first');
    const byVenue = Object.fromEntries(r.verdict.followers.map((f) => [f.venue, f.lagMs]));
    expect(Object.keys(byVenue).sort()).toEqual(['kucoin', 'mexc']);
    expect(byVenue.kucoin).toBeGreaterThan(70);
    expect(byVenue.kucoin).toBeLessThan(130);
    expect(byVenue.mexc).toBeGreaterThan(270);
    expect(r.verdict.detail).toMatch(/no measurable gap between them/i);
  });

  it('reports the same answer whichever of the tied leaders sorts first', () => {
    const a = analyseVenues({ binance: venue(path), okx: venue(path, 0), kucoin: venue(path, 200) }, opts);
    const b = analyseVenues({ binance: venue(path, 0), okx: venue(path), kucoin: venue(path, 200) }, opts);
    expect(a.verdict.leaders).toEqual(b.verdict.leaders);
    expect(a.verdict.headline).toBe(b.verdict.headline);
  });

  it('still names a single leader when it stands alone', () => {
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 300) }, opts);
    expect(r.verdict.leaders).toEqual(['binance']);
    expect(r.verdict.leader).toBe('binance');
    expect(r.verdict.headline).toBe('Binance moves first');
  });

  it('exposes a lag curve whose peak sits at the measured lag', () => {
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 300) }, opts);
    const curve = r.pairs[0].curve;
    const best = curve.reduce((a, b) => (b.corr > a.corr ? b : a));
    expect(best.lagMs).toBe(300);
  });
});

describe('analyseVenues: stays honest when there is nothing to find', () => {
  it('does not claim a lead between unrelated price paths', () => {
    let claimed = 0;
    for (let seed = 10; seed < 30; seed++) {
      const r = analyseVenues(
        { binance: venue(jumpPath(seed, WINDOW_SEC * 1000)), okx: venue(jumpPath(seed + 1000, WINDOW_SEC * 1000)) },
        opts,
      );
      if (r.pairs[0].confidence !== 'none') claimed++;
    }
    expect(claimed).toBeLessThanOrEqual(2); // chance only, out of 20 independent trials
  });

  it('is inconclusive, with a reason, when prices barely move', () => {
    const flat = { times: [0, 1000], mids: [86_000, 86_000.01] };
    const r = analyseVenues({ binance: venue(flat), okx: venue(flat, 200) }, opts);
    expect(r.pairs[0].confidence).toBe('none');
    expect(r.verdict.kind).toBe('inconclusive');
    expect(r.verdict.headline).toMatch(/not enough|no reliable/i);
    expect(r.verdict.detail.length).toBeGreaterThan(20);
  });

  it('is inconclusive when only one venue has data', () => {
    const r = analyseVenues({ binance: venue(jumpPath(5, WINDOW_SEC * 1000)) }, opts);
    expect(r.pairs).toEqual([]);
    expect(r.verdict.kind).toBe('inconclusive');
  });

  it('skips a venue with no ticks instead of failing', () => {
    const empty: TickSeries = { t: new Float64Array(0), bid: new Float64Array(0), ask: new Float64Array(0) };
    const path = jumpPath(2, WINDOW_SEC * 1000);
    const r = analyseVenues({ binance: venue(path), okx: venue(path, 100), mexc: empty }, opts);
    expect(r.pairs.map((p) => `${p.a}-${p.b}`)).toEqual(['binance-okx']);
  });
});

describe('analyseVenues: structure', () => {
  it('always reports pairs in a stable venue order', () => {
    const path = jumpPath(3, WINDOW_SEC * 1000);
    const data: Partial<Record<ExchangeType, TickSeries>> = { mexc: venue(path, 50), binance: venue(path), kucoin: venue(path, 20) };
    const r = analyseVenues(data, opts);
    expect(r.pairs.map((p) => `${p.a}-${p.b}`)).toEqual(['binance-kucoin', 'binance-mexc', 'kucoin-mexc']);
  });
});

/** A pair result as the analysis produces it, with only the fields the estimator reads. */
const P = (a: PairLeadLag['a'], b: PairLeadLag['b'], lagMs: number, pnr: number): PairLeadLag => ({
  a,
  b,
  lagMs,
  peakCorr: 0.3,
  zeroLagCorr: 0.1,
  peakToNoise: pnr,
  activeBins: 400,
  confidence: pnr >= 8 ? 'high' : pnr >= 5 ? 'moderate' : pnr >= 3 ? 'low' : 'none',
  relation: Math.abs(lagMs) < 50 ? 'simultaneous' : lagMs > 0 ? 'a-leads' : 'b-leads',
  curve: [],
});

describe('estimateDelays: one consistent ordering from all the pairs', () => {
  it('recovers per-venue delays exactly when the pairs agree', () => {
    const fit = estimateDelays([P('binance', 'okx', 100, 20), P('binance', 'kucoin', 400, 20), P('okx', 'kucoin', 300, 20)])!;
    expect(fit.delays.get('binance')).toBeCloseTo(0, 6);
    expect(fit.delays.get('okx')).toBeCloseTo(100, 6);
    expect(fit.delays.get('kucoin')).toBeCloseTo(400, 6);
    expect(fit.fitErrorMs).toBeCloseTo(0, 6);
  });

  it('trusts the strongly measured pairs over a weakly measured one that disagrees', () => {
    // A-B=100 and A-C=200 are clear; B-C=50 is weak and contradicts the other two (they imply 100).
    const fit = estimateDelays([P('binance', 'okx', 100, 20), P('binance', 'kucoin', 200, 20), P('okx', 'kucoin', 50, 3.5)])!;
    const gap = fit.delays.get('kucoin')! - fit.delays.get('okx')!;
    expect(gap).toBeGreaterThan(85);
    expect(gap).toBeLessThan(100);
    expect(fit.fitErrorMs).toBeGreaterThan(0);
  });

  it('leaves out a venue that has no reliable pair, and ignores pairs with no signal', () => {
    const fit = estimateDelays([P('binance', 'okx', 100, 20), P('okx', 'mexc', 30, 1)])!;
    expect([...fit.delays.keys()].sort()).toEqual(['binance', 'okx']);
  });

  it('returns null when nothing is measurable', () => {
    expect(estimateDelays([])).toBeNull();
    expect(estimateDelays([P('binance', 'okx', 100, 1)])).toBeNull();
  });

  it('shifts the earliest venue to zero', () => {
    const fit = estimateDelays([P('okx', 'binance', -80, 20)])!; // binance leads okx by 80
    expect(Math.min(...fit.delays.values())).toBeCloseTo(0, 6);
    expect(fit.delays.get('okx')).toBeCloseTo(80, 6);
  });
});

describe('buildVerdict: a stable answer from noisy, partly contradictory pairs', () => {
  const venues = ['binance', 'okx', 'kucoin', 'mexc'] as const;
  // Pair results measured on real data (BTC/USDT, 2026-10-05) over three different windows.
  const w60 = [P('binance', 'okx', 94, 6.0), P('binance', 'kucoin', 37, 11.9), P('binance', 'mexc', 94, 8.8), P('okx', 'kucoin', -101, 5.5), P('okx', 'mexc', -360, 3.9), P('kucoin', 'mexc', 72, 6.1)];
  const w120 = [P('binance', 'okx', 148, 5.9), P('binance', 'kucoin', 20, 17.9), P('binance', 'mexc', 99, 14.2), P('okx', 'kucoin', -11, 5.6), P('okx', 'mexc', -104, 4.8), P('kucoin', 'mexc', 79, 7.7)];
  const w300 = [P('binance', 'okx', 114, 8.2), P('binance', 'kucoin', 23, 22.2), P('binance', 'mexc', 84, 13.5), P('okx', 'kucoin', -8, 5.9), P('okx', 'mexc', -26, 5.5), P('kucoin', 'mexc', 14, 11.2)];
  const verdict = (pairs: PairLeadLag[]) => buildVerdict([...venues], pairs, buildLeaderboard([...venues], pairs), 50, 100, 150);

  it('names Binance among the leaders in every window, and never names OKX', () => {
    for (const pairs of [w60, w120, w300]) {
      const v = verdict(pairs);
      expect(v.kind).toBe('leader');
      expect(v.leaders).toContain('binance');
      expect(v.leaders).not.toContain('okx');
    }
  });

  it('gives the same set of leaders whichever window is used', () => {
    const sets = [w60, w120, w300].map((p) => verdict(p).leaders.join(','));
    expect(new Set(sets).size).toBe(1);
  });

  it('admits when the pairs contradict each other, and does not claim high confidence then', () => {
    const v = verdict(w60);
    expect(v.fitErrorMs).not.toBeNull();
    if (v.fitErrorMs! > 75) {
      expect(v.detail).toMatch(/approximate|disagree/i);
      expect(v.confidence).not.toBe('high');
    }
  });

  it('reports a follower delay relative to the leaders, consistent with the pairs', () => {
    const v = verdict(w300);
    const okx = v.followers.find((f) => f.venue === 'okx')!;
    expect(okx.lagMs).toBeGreaterThan(50);
    expect(okx.lagMs).toBeLessThan(150);
  });
});

