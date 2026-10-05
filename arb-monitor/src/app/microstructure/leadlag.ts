import type {
  Confidence,
  ExchangeType,
  FollowerLag,
  LeaderboardEntry,
  PairLeadLag,
  Verdict,
} from '@arb-monitor/shared-types';
import { midOf, TickSeries, VENUE_LABEL, VENUES } from './tick';

/*
 * Lead-lag analysis between venues.
 *
 * Method: put every venue's mid price on one time grid (last quote carried forward), take
 * basis-point returns, and cross-correlate each pair over a range of shifts. If venue A's moves
 * reappear on venue B some ms later, the correlation peaks at that shift. The peak is only
 * believed when it stands well above the correlation seen at shifts far outside the search range,
 * where no real relationship can exist (the noise floor). Positive lag: a leads b.
 */

export interface Grid {
  startMs: number;
  binMs: number;
  bins: number;
}

/** A grid of `windowSec` of history ending at `endMs`. Grid point k is at startMs + k * binMs. */
export function gridFor(endMs: number, windowSec: number, binMs: number): Grid {
  const bins = Math.max(1, Math.floor((windowSec * 1000) / binMs));
  return { startMs: endMs - bins * binMs, binMs, bins };
}

/** Mid price at each grid point, last quote carried forward; NaN before the first tick or once the quote is too old. */
export function resampleMid(series: TickSeries, grid: Grid, maxStaleMs: number): Float64Array {
  const { bid, ask } = resampleBook(series, grid, maxStaleMs);
  const out = new Float64Array(grid.bins);
  for (let k = 0; k < grid.bins; k++) out[k] = Number.isNaN(bid[k]) ? NaN : midOf(bid[k], ask[k]);
  return out;
}

/** Best bid and ask at each grid point, last quote carried forward (NaN where unknown or stale). */
export function resampleBook(
  series: TickSeries,
  grid: Grid,
  maxStaleMs: number,
): { bid: Float64Array; ask: Float64Array } {
  const bid = new Float64Array(grid.bins).fill(NaN);
  const ask = new Float64Array(grid.bins).fill(NaN);
  const n = series.t.length;
  let idx = -1;
  for (let k = 0; k < grid.bins; k++) {
    const T = grid.startMs + k * grid.binMs;
    while (idx + 1 < n && series.t[idx + 1] <= T) idx++;
    if (idx < 0 || T - series.t[idx] > maxStaleMs) continue;
    bid[k] = series.bid[idx];
    ask[k] = series.ask[idx];
  }
  return { bid, ask };
}

/** 1e4 * ln(m[k] / m[k-1]); NaN wherever either price is unknown. */
export function bpsReturns(mid: Float64Array): Float64Array {
  const r = new Float64Array(mid.length).fill(NaN);
  for (let k = 1; k < mid.length; k++) {
    const a = mid[k - 1];
    const b = mid[k];
    if (a > 0 && b > 0) r[k] = 1e4 * Math.log(b / a);
  }
  return r;
}

/** Pearson correlation of a[k] with b[k + lag] over the indices where both are known. NaN if too few pairs. */
function correlationAtLag(a: Float64Array, b: Float64Array, lag: number, minPairs: number): number {
  const start = Math.max(0, -lag);
  const end = Math.min(a.length, b.length - lag);
  let n = 0;
  let sx = 0;
  let sy = 0;
  let sxx = 0;
  let syy = 0;
  let sxy = 0;
  for (let k = start; k < end; k++) {
    const x = a[k];
    const y = b[k + lag];
    if (x !== x || y !== y) continue;
    n++;
    sx += x;
    sy += y;
    sxx += x * x;
    syy += y * y;
    sxy += x * y;
  }
  if (n < minPairs) return NaN;
  const mx = sx / n;
  const my = sy / n;
  const vx = sxx / n - mx * mx;
  const vy = syy / n - my * my;
  if (vx <= 1e-12 || vy <= 1e-12) return NaN;
  return (sxy / n - mx * my) / Math.sqrt(vx * vy);
}

export interface PairOptions {
  binMs: number;
  searchBins: number;
  backgroundBins: number;
  minActiveBins: number;
  minPairs: number;
}

type PairResult = Omit<PairLeadLag, 'a' | 'b'>;

const RANK: Record<Confidence, number> = { none: 0, low: 1, moderate: 2, high: 3 };

function classify(peakToNoise: number | null, activeBins: number, minActiveBins: number): Confidence {
  if (peakToNoise === null || activeBins < minActiveBins) return 'none';
  if (peakToNoise >= 8) return 'high';
  if (peakToNoise >= 5) return 'moderate';
  if (peakToNoise >= 3) return 'low';
  return 'none';
}

/** Lead-lag between two return series (a leads when the result lag is positive). */
export function analysePair(ra: Float64Array, rb: Float64Array, o: PairOptions): PairResult {
  const S = o.searchBins;
  const maxLag = S + o.backgroundBins;
  const c = new Map<number, number>();
  for (let L = -maxLag; L <= maxLag; L++) c.set(L, correlationAtLag(ra, rb, L, o.minPairs));

  let activeBins = 0;
  const n = Math.min(ra.length, rb.length);
  for (let k = 0; k < n; k++) {
    const x = ra[k];
    const y = rb[k];
    if (x === x && y === y && (x !== 0 || y !== 0)) activeBins++;
  }

  const curve: Array<{ lagMs: number; corr: number }> = [];
  let best = -Infinity;
  let bestLag = 0;
  for (let L = -S; L <= S; L++) {
    const v = c.get(L)!;
    if (Number.isNaN(v)) continue;
    curve.push({ lagMs: L * o.binMs, corr: v });
    if (v > best) {
      best = v;
      bestLag = L;
    }
  }
  const zeroLagCorr = c.get(0)!;
  const unmeasured: PairResult = {
    lagMs: null,
    peakCorr: null,
    zeroLagCorr: Number.isNaN(zeroLagCorr) ? null : zeroLagCorr,
    peakToNoise: null,
    activeBins,
    confidence: 'none',
    relation: 'unclear',
    curve,
  };
  if (curve.length === 0 || best <= 0) return unmeasured;

  // Noise floor: correlation at shifts outside the search range, where nothing real can show up.
  const bg: number[] = [];
  for (let L = S + 1; L <= maxLag; L++) {
    for (const v of [c.get(L)!, c.get(-L)!]) if (!Number.isNaN(v)) bg.push(v);
  }
  if (bg.length < 10) return unmeasured;
  const mean = bg.reduce((s, v) => s + v, 0) / bg.length;
  const sd = Math.sqrt(bg.reduce((s, v) => s + (v - mean) ** 2, 0) / bg.length);
  const peakToNoise = (best - mean) / Math.max(sd, 1e-6);

  // Sub-bin refinement: fit a parabola through the peak and its neighbours.
  let delta = 0;
  const ym = c.get(bestLag - 1)!;
  const yp = c.get(bestLag + 1)!;
  if (!Number.isNaN(ym) && !Number.isNaN(yp)) {
    const denom = ym - 2 * best + yp;
    if (denom < 0) delta = Math.max(-0.5, Math.min(0.5, (0.5 * (ym - yp)) / denom));
  }
  const lagMs = (bestLag + delta) * o.binMs;

  const confidence = classify(peakToNoise, activeBins, o.minActiveBins);
  const band = o.binMs / 2;
  const relation =
    confidence === 'none' ? 'unclear' : Math.abs(lagMs) < band ? 'simultaneous' : lagMs > 0 ? 'a-leads' : 'b-leads';

  return { lagMs, peakCorr: best, zeroLagCorr: Number.isNaN(zeroLagCorr) ? null : zeroLagCorr, peakToNoise, activeBins, confidence, relation, curve };
}

export interface AnalysisOptions {
  endMs: number;
  windowSec: number;
  binMs: number;
  /** How far either way to look for a lead (ms). */
  searchMs?: number;
  /** Extra range beyond the search range used to measure the noise floor (ms). */
  backgroundMs?: number;
  /** A carried-forward quote older than this is treated as unknown (ms). */
  maxStaleMs?: number;
  minActiveBins?: number;
}

export interface AnalysisResult {
  pairs: PairLeadLag[];
  leaderboard: LeaderboardEntry[];
  verdict: Verdict;
  /** Venues that had enough data to be compared. */
  venues: ExchangeType[];
  /** Differences smaller than this cannot be told apart at the chosen bin size. */
  resolutionBandMs: number;
}

export function analyseVenues(
  data: Partial<Record<ExchangeType, TickSeries>>,
  opts: AnalysisOptions,
): AnalysisResult {
  const grid = gridFor(opts.endMs, opts.windowSec, opts.binMs);
  const maxStale = opts.maxStaleMs ?? 30_000;
  const pairOpts: PairOptions = {
    binMs: opts.binMs,
    searchBins: Math.max(2, Math.round((opts.searchMs ?? 2_000) / opts.binMs)),
    backgroundBins: Math.max(10, Math.round((opts.backgroundMs ?? 6_000) / opts.binMs)),
    minActiveBins: opts.minActiveBins ?? 150,
    minPairs: 100,
  };

  const returns = new Map<ExchangeType, Float64Array>();
  for (const v of VENUES) {
    const s = data[v];
    if (!s || s.t.length === 0) continue;
    const mid = resampleMid(s, grid, maxStale);
    if (mid.every(Number.isNaN)) continue;
    returns.set(v, bpsReturns(mid));
  }
  const venues = VENUES.filter((v) => returns.has(v));

  const pairs: PairLeadLag[] = [];
  for (let i = 0; i < venues.length; i++) {
    for (let j = i + 1; j < venues.length; j++) {
      const r = analysePair(returns.get(venues[i])!, returns.get(venues[j])!, pairOpts);
      pairs.push({ a: venues[i], b: venues[j], ...r });
    }
  }

  const band = opts.binMs / 2;
  const leaderboard = buildLeaderboard(venues, pairs);
  const verdict = buildVerdict(venues, pairs, leaderboard, band, opts.binMs, pairOpts.minActiveBins);
  return { pairs, leaderboard, verdict, venues, resolutionBandMs: band };
}

export interface DelayFit {
  /** Delay of each comparable venue behind the earliest one (ms); the earliest is 0. */
  delays: Map<ExchangeType, number>;
  /** Weighted RMS disagreement between the fitted delays and the measured pair lags (ms). */
  fitErrorMs: number;
}

/**
 * One delay per venue, fitted to ALL the pairwise lags at once (weighted least squares): each reliable
 * pair says "delay(b) - delay(a) = lag", weighted by how far its peak stands above the noise. This
 * keeps the ordering consistent (transitive) when individual pairs are noisy or contradict each other,
 * and the leftover disagreement is reported as an honest uncertainty.
 */
export function estimateDelays(pairs: PairLeadLag[]): DelayFit | null {
  const usable = pairs.filter((p) => p.confidence !== 'none' && p.lagMs !== null && p.peakToNoise !== null);
  if (usable.length === 0) return null;

  // Only venues connected to each other through reliable pairs can be placed on one time line.
  const adj = new Map<ExchangeType, Set<ExchangeType>>();
  for (const p of usable) {
    if (!adj.has(p.a)) adj.set(p.a, new Set());
    if (!adj.has(p.b)) adj.set(p.b, new Set());
    adj.get(p.a)!.add(p.b);
    adj.get(p.b)!.add(p.a);
  }
  let best: ExchangeType[] = [];
  const seen = new Set<ExchangeType>();
  for (const start of adj.keys()) {
    if (seen.has(start)) continue;
    const comp: ExchangeType[] = [];
    const stack = [start];
    seen.add(start);
    while (stack.length) {
      const v = stack.pop() as ExchangeType;
      comp.push(v);
      for (const w of adj.get(v) ?? []) {
        if (!seen.has(w)) {
          seen.add(w);
          stack.push(w);
        }
      }
    }
    if (comp.length > best.length) best = comp;
  }
  if (best.length < 2) return null;

  const vs = VENUES.filter((v) => best.includes(v));
  const idx = new Map(vs.map((v, i) => [v, i]));
  const n = vs.length;
  const inComp = usable.filter((p) => idx.has(p.a) && idx.has(p.b));
  const weight = (p: PairLeadLag) => Math.min(p.peakToNoise as number, 20) ** 2;

  // Normal equations of  sum w * (d[b] - d[a] - lag)^2, with d[0] fixed at 0.
  const A = Array.from({ length: n }, () => new Array<number>(n).fill(0));
  const rhs = new Array<number>(n).fill(0);
  for (const p of inComp) {
    const w = weight(p);
    const i = idx.get(p.a) as number;
    const j = idx.get(p.b) as number;
    A[i][i] += w;
    A[j][j] += w;
    A[i][j] -= w;
    A[j][i] -= w;
    rhs[j] += w * (p.lagMs as number);
    rhs[i] -= w * (p.lagMs as number);
  }
  const m = n - 1;
  const M = Array.from({ length: m }, (_, r) => [...A[r + 1].slice(1), rhs[r + 1]]);
  for (let c = 0; c < m; c++) {
    let piv = c;
    for (let r = c + 1; r < m; r++) if (Math.abs(M[r][c]) > Math.abs(M[piv][c])) piv = r;
    [M[c], M[piv]] = [M[piv], M[c]];
    if (Math.abs(M[c][c]) < 1e-12) return null;
    for (let r = 0; r < m; r++) {
      if (r === c) continue;
      const f = M[r][c] / M[c][c];
      for (let k = c; k <= m; k++) M[r][k] -= f * M[c][k];
    }
  }
  const d = [0, ...M.map((row, i) => row[m] / row[i])];
  const lo = Math.min(...d);
  const delays = new Map<ExchangeType, number>(vs.map((v, i) => [v, d[i] - lo]));

  let num = 0;
  let den = 0;
  for (const p of inComp) {
    const w = weight(p);
    const r = (delays.get(p.b) as number) - (delays.get(p.a) as number) - (p.lagMs as number);
    num += w * r * r;
    den += w;
  }
  return { delays, fitErrorMs: Math.sqrt(num / den) };
}

/** Per venue: how far ahead of the others it is, on average (from the fitted delays), plus pair counts. */
export function buildLeaderboard(venues: ExchangeType[], pairs: PairLeadLag[]): LeaderboardEntry[] {
  const fit = estimateDelays(pairs);
  const entries = venues.map((venue) => {
    let leads = 0;
    let follows = 0;
    let reliablePairs = 0;
    for (const p of pairs) {
      if (p.confidence === 'none' || p.lagMs === null) continue;
      if (p.a !== venue && p.b !== venue) continue;
      reliablePairs++;
      if (p.relation === 'simultaneous' || p.relation === 'unclear') continue;
      const lead = p.a === venue ? p.lagMs : -p.lagMs;
      if (lead > 0) leads++;
      else follows++;
    }
    let leadMs: number | null = null;
    if (fit && fit.delays.has(venue)) {
      const others = [...fit.delays.entries()].filter(([v]) => v !== venue).map(([, dl]) => dl);
      leadMs = others.reduce((s, v) => s + v, 0) / others.length - (fit.delays.get(venue) as number);
    }
    return { venue, leadMs, leads, follows, reliablePairs } satisfies LeaderboardEntry;
  });
  return entries.sort((x, y) => (y.leadMs ?? -Infinity) - (x.leadMs ?? -Infinity));
}

const roundTo10 = (ms: number) => Math.round(ms / 10) * 10;

const confidenceOfRank = (rank: number): Confidence =>
  (Object.keys(RANK) as Confidence[]).find((k) => RANK[k] === rank) ?? 'low';

const joinNames = (names: string[]): string =>
  names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;

export function buildVerdict(
  venues: ExchangeType[],
  pairs: PairLeadLag[],
  _leaderboard: LeaderboardEntry[],
  band: number,
  binMs: number,
  minActiveBins: number,
): Verdict {
  const none: Verdict = {
    kind: 'inconclusive',
    headline: 'Not enough signal to name a leader',
    detail: '',
    confidence: 'none',
    leader: null,
    leaders: [],
    followers: [],
    fitErrorMs: null,
  };
  if (venues.length < 2) {
    return { ...none, detail: 'Only one venue has data so far. Wait for the other feeds to connect.' };
  }
  const reliable = pairs.filter((p) => p.confidence !== 'none' && p.lagMs !== null);
  const fit = estimateDelays(pairs);
  if (reliable.length === 0 || !fit) {
    const quiet = pairs.every((p) => p.activeBins < minActiveBins);
    return {
      ...none,
      detail: quiet
        ? 'Prices barely moved in this window, so there is nothing to compare. Choose a longer window or wait for more market activity.'
        : 'Moves on these venues do not line up with any consistent delay in this window. That is a real result: no venue is reliably first right now.',
    };
  }

  // Leaders: every venue within the timing resolution of the earliest one. Defined on the fitted
  // delays (one consistent time line), so the answer does not flip when a single pair is noisy.
  const inFit = VENUES.filter((v) => fit.delays.has(v));
  const leaders = inFit.filter((v) => (fit.delays.get(v) as number) <= band);
  const approximate = fit.fitErrorMs > 1.5 * band;
  const caveat = approximate
    ? ` These delays are approximate: the pairs disagree by about ±${roundTo10(fit.fitErrorMs)} ms, so do not over-read the exact numbers.`
    : '';
  const strongest = reliable.reduce<Confidence>((m, p) => (RANK[p.confidence] > RANK[m] ? p.confidence : m), 'none');
  const downgrade = (c: Confidence): Confidence => (approximate && c === 'high' ? 'moderate' : approximate && c === 'moderate' ? 'low' : c);

  if (leaders.length === inFit.length) {
    return {
      kind: 'simultaneous',
      headline: 'No venue leads at this resolution',
      detail: `Price moves appear on all measured venues within about ${Math.round(band)} ms of each other, which is as fine as this analysis can resolve.${caveat}`,
      confidence: downgrade(strongest),
      leader: null,
      leaders: [],
      followers: [],
      fitErrorMs: fit.fitErrorMs,
    };
  }

  const leaderDelay = leaders.reduce((s, v) => s + (fit.delays.get(v) as number), 0) / leaders.length;
  const followers: FollowerLag[] = [];
  const ranks: number[] = [];
  for (const f of inFit.filter((v) => !leaders.includes(v))) {
    const linking = reliable.filter((p) => (leaders.includes(p.a) && p.b === f) || (leaders.includes(p.b) && p.a === f));
    const rank = linking.length ? Math.min(...linking.map((p) => RANK[p.confidence])) : 1;
    const conf = downgrade(confidenceOfRank(rank));
    followers.push({ venue: f, lagMs: (fit.delays.get(f) as number) - leaderDelay, confidence: conf });
    ranks.push(RANK[conf]);
  }
  followers.sort((x, y) => x.lagMs - y.lagMs);
  ranks.sort((x, y) => x - y);
  const confidence = confidenceOfRank(ranks[Math.floor((ranks.length - 1) / 2)] ?? 1);

  const names = leaders.map((v) => VENUE_LABEL[v]);
  const list = followers.map((f) => `${VENUE_LABEL[f.venue]} about ${roundTo10(f.lagMs)} ms later`).join(', ');
  const accuracy = `as seen from this server; timing is accurate to about ±${Math.round(binMs / 2)} ms`;
  const detail =
    leaders.length === 1
      ? `${names[0]}'s price changes reach ${list} (${accuracy}).${caveat}`
      : `${joinNames(names)} show no measurable gap between them (within ±${Math.round(band)} ms). Their moves reach ${list} (${accuracy}).${caveat}`;
  return {
    kind: 'leader',
    headline: `${joinNames(names)} move${leaders.length === 1 ? 's' : ''} first`,
    detail,
    confidence,
    leader: leaders.length === 1 ? leaders[0] : null,
    leaders,
    followers,
    fitErrorMs: fit.fitErrorMs,
  };
}
