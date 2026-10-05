import type {
  FollowDecayPoint,
  FollowEvent,
  FollowHistogramBin,
  FollowParams,
  FollowStats,
} from '@arb-monitor/shared-types';
import { gridFor, resampleBook, resampleMid } from './leadlag';
import type { TickSeries } from './tick';

/*
 * "Can we follow it?" Event study on real ticks.
 *
 * A micro-trend is a move of at least `thresholdBps` on the leader within `triggerWindowMs`. After
 * `latencyMs` (our reaction plus order time) we would trade the follower in the same direction as a
 * taker: buy at its ask (or sell at its bid), hold for `holdMs`, then close at the opposite side.
 * If the follower had already made most of the move by then, there is nothing left to follow and
 * the event is recorded as "caught up" rather than traded.
 *
 * Honesty rules baked in: the spread is paid on entry and exit, fees are charged on both sides,
 * positions never overlap (one move is never counted twice), and events whose exit would fall
 * after the data ends are dropped instead of guessed.
 */

export interface FollowRunOptions {
  endMs: number;
  windowSec: number;
  leader: TickSeries;
  follower: TickSeries;
  params: Pick<FollowParams, 'thresholdBps' | 'triggerWindowMs' | 'latencyMs' | 'holdMs' | 'feeBpsPerSide'>;
  /** Simulation time step (ms). */
  binMs?: number;
  /** If the follower already covered at least this share of the leader's move, skip the event. */
  maxCatchUpPct?: number;
  holdCurveMs?: number[];
  /** How long after the trigger to look for the follower's response (ms). */
  lookAheadMs?: number;
  maxStaleMs?: number;
}

export interface FollowRunResult {
  stats: FollowStats;
  decay: FollowDecayPoint[];
  histogram: FollowHistogramBin[];
  /** Every detected event, oldest first. */
  events: FollowEvent[];
}

export const DEFAULT_HOLD_CURVE_MS = [100, 250, 500, 1000, 2000, 5000];

const mean = (xs: number[]): number | null => (xs.length ? xs.reduce((s, v) => s + v, 0) / xs.length : null);
const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const share = (xs: number[], pred: (v: number) => boolean): number | null =>
  xs.length ? xs.filter(pred).length / xs.length : null;

export function runFollowStudy(o: FollowRunOptions): FollowRunResult {
  const bin = o.binMs ?? 25;
  const maxStale = o.maxStaleMs ?? 30_000;
  const maxCatchUp = (o.maxCatchUpPct ?? 80) / 100;
  const { thresholdBps, triggerWindowMs, latencyMs, holdMs, feeBpsPerSide } = o.params;

  const grid = gridFor(o.endMs, o.windowSec, bin);
  const n = grid.bins;
  const L = resampleMid(o.leader, grid, maxStale);
  const F = resampleBook(o.follower, grid, maxStale);
  const Fmid = new Float64Array(n);
  for (let k = 0; k < n; k++) Fmid[k] = (F.bid[k] + F.ask[k]) / 2;

  const W = Math.max(1, Math.round(triggerWindowMs / bin));
  const latBins = Math.max(0, Math.round(latencyMs / bin));
  const holdBins = Math.max(1, Math.round(holdMs / bin));
  const lookBins = Math.max(1, Math.round((o.lookAheadMs ?? 5_000) / bin));
  // After an event, the position is open until it is closed: no new event before then.
  const cooldown = Math.max(W, latBins + holdBins, 1);
  const lastDecision = n - 1 - latBins - holdBins;

  const events: FollowEvent[] = [];
  const tradedEntries: Array<{ dir: 1 | -1; kd: number; entry: number }> = [];

  let k = W;
  while (k <= lastDecision) {
    const a = L[k];
    const b = L[k - W];
    if (!(a > 0 && b > 0)) {
      k++;
      continue;
    }
    const move = 1e4 * Math.log(a / b);
    if (Math.abs(move) < thresholdBps) {
      k++;
      continue;
    }
    const dir: 1 | -1 = move > 0 ? 1 : -1;
    const kd = k + latBins;
    const ke = kd + holdBins;
    const t = grid.startMs + k * bin;
    const base = Fmid[k - W];

    // How quickly the follower covers half of the leader's move (independent of what we trade).
    let responseMs: number | null = null;
    if (base > 0) {
      for (let j = k; j <= Math.min(n - 1, k + lookBins); j++) {
        if (!(Fmid[j] > 0)) continue;
        if (dir * 1e4 * Math.log(Fmid[j] / base) >= 0.5 * Math.abs(move)) {
          responseMs = (j - k) * bin;
          break;
        }
      }
    }

    const haveData = base > 0 && Fmid[kd] > 0 && F.ask[kd] > 0 && F.bid[kd] > 0 && F.bid[ke] > 0 && F.ask[ke] > 0;
    if (!haveData) {
      events.push({ t, direction: dir > 0 ? 'up' : 'down', leaderMoveBps: move, followerCaughtUpPct: null, outcome: 'no-data', grossBps: null, netBps: null, responseMs });
    } else {
      const caught = (dir * 1e4 * Math.log(Fmid[kd] / base)) / Math.abs(move);
      if (caught >= maxCatchUp) {
        events.push({ t, direction: dir > 0 ? 'up' : 'down', leaderMoveBps: move, followerCaughtUpPct: caught * 100, outcome: 'caught-up', grossBps: null, netBps: null, responseMs });
      } else {
        const entry = dir > 0 ? F.ask[kd] : F.bid[kd];
        const exit = dir > 0 ? F.bid[ke] : F.ask[ke];
        const gross = dir > 0 ? 1e4 * Math.log(exit / entry) : 1e4 * Math.log(entry / exit);
        events.push({
          t,
          direction: dir > 0 ? 'up' : 'down',
          leaderMoveBps: move,
          followerCaughtUpPct: caught * 100,
          outcome: 'traded',
          grossBps: gross,
          netBps: gross - 2 * feeBpsPerSide,
          responseMs,
        });
        tradedEntries.push({ dir, kd, entry });
      }
    }
    k += cooldown;
  }

  const traded = events.filter((e) => e.outcome === 'traded');
  const gross = traded.map((e) => e.grossBps as number);
  const net = traded.map((e) => e.netBps as number);
  const meanGross = mean(gross);

  const stats: FollowStats = {
    detected: events.length,
    traded: traded.length,
    caughtUp: events.filter((e) => e.outcome === 'caught-up').length,
    noData: events.filter((e) => e.outcome === 'no-data').length,
    winRateGross: share(gross, (v) => v > 0),
    winRateNet: share(net, (v) => v > 0),
    meanGrossBps: meanGross,
    medianGrossBps: median(gross),
    meanNetBps: mean(net),
    totalNetBps: net.length ? net.reduce((s, v) => s + v, 0) : null,
    breakEvenFeeBpsPerSide: meanGross === null ? null : meanGross / 2,
    medianResponseMs: median(events.map((e) => e.responseMs).filter((v): v is number => v !== null)),
  };

  const decay: FollowDecayPoint[] = (o.holdCurveMs ?? DEFAULT_HOLD_CURVE_MS).map((h) => {
    const hb = Math.max(1, Math.round(h / bin));
    const g: number[] = [];
    for (const { dir, kd, entry } of tradedEntries) {
      const ke = kd + hb;
      if (ke > n - 1) continue;
      const exit = dir > 0 ? F.bid[ke] : F.ask[ke];
      if (!(exit > 0)) continue;
      g.push(dir > 0 ? 1e4 * Math.log(exit / entry) : 1e4 * Math.log(entry / exit));
    }
    return { holdMs: h, meanGrossBps: mean(g), n: g.length };
  });

  return { stats, decay, histogram: histogramOf(net), events };
}

/** Counts of net results in equal-width bins (width chosen from the spread of the data). */
export function histogramOf(values: number[]): FollowHistogramBin[] {
  if (values.length === 0) return [];
  const min = Math.min(...values);
  const max = Math.max(...values);
  const span = max - min;
  const width = span <= 10 ? 0.5 : span <= 20 ? 1 : span <= 40 ? 2 : span <= 100 ? 5 : 10;
  const lo = Math.floor(min / width) * width;
  let hi = Math.ceil(max / width) * width;
  if (hi <= lo) hi = lo + width;
  const count = Math.round((hi - lo) / width);
  const bins: FollowHistogramBin[] = Array.from({ length: count }, (_, i) => ({
    fromBps: lo + i * width,
    toBps: lo + (i + 1) * width,
    count: 0,
  }));
  for (const v of values) {
    const i = Math.min(count - 1, Math.max(0, Math.floor((v - lo) / width)));
    bins[i].count++;
  }
  return bins;
}
