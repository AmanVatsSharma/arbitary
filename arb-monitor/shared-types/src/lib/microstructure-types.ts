import type { ExchangeType, FeedStatus } from './shared-types';

/*
 * Contract for the Lead-Lag page: tick-level cross-exchange analytics.
 *
 * Every number is measured from public market-data WebSocket feeds, timestamped when OUR server
 * received each update (one clock, so venues are comparable). "Lead" therefore means "shows up
 * earlier at this server", which includes each venue's network path to us. No keys are involved.
 */

/** How sure we are about a measured relationship. 'none' means do not act on it. */
export type Confidence = 'high' | 'moderate' | 'low' | 'none';

export interface VenueFeedHealth {
  venue: ExchangeType;
  state: FeedStatus;
  /** Raw messages per second over the recent window (includes size-only book updates). */
  messagesPerSec: number;
  /** Price-changing updates per second over the analysis window. */
  ticksPerSec: number;
  lastMessageAgeMs: number | null;
  /** Gap between consecutive price changes. */
  medianGapMs: number | null;
  p95GapMs: number | null;
  /** The finest timing this feed can resolve: its own cadence. Coarser feeds blur lead-lag. */
  resolutionMs: number | null;
  /** Median of (our receive time minus the exchange's own timestamp); includes clock skew. null if the feed carries no timestamp. */
  exchangeStampLagMs: number | null;
  /** Current bid-ask spread in basis points. */
  spreadBps: number | null;
  reconnects: number;
  /** What this feed is, e.g. "bookTicker (every update)". */
  channel: string;
}

export type LeadRelation = 'a-leads' | 'b-leads' | 'simultaneous' | 'unclear';

export interface PairLeadLag {
  a: ExchangeType;
  b: ExchangeType;
  /** Positive: a's moves appear this many ms before b's. Negative: b leads. null when unmeasurable. */
  lagMs: number | null;
  /** Correlation of 1-bin returns at the best lag. */
  peakCorr: number | null;
  /** Correlation with no shift, for comparison. */
  zeroLagCorr: number | null;
  /** How many times the peak stands above the background noise of far-away lags. */
  peakToNoise: number | null;
  /** Bins in which at least one venue's price moved: the real evidence behind the number. */
  activeBins: number;
  confidence: Confidence;
  relation: LeadRelation;
  /** Correlation by lag (a vs b shifted), for the lag curve chart. */
  curve: Array<{ lagMs: number; corr: number }>;
}

export interface LeaderboardEntry {
  venue: ExchangeType;
  /** Average ms by which this venue's moves precede the others' (reliable pairs only). null if no reliable pair. */
  leadMs: number | null;
  leads: number;
  follows: number;
  reliablePairs: number;
}

export interface FollowerLag {
  venue: ExchangeType;
  lagMs: number;
  confidence: Confidence;
}

export interface Verdict {
  kind: 'leader' | 'simultaneous' | 'inconclusive';
  headline: string;
  detail: string;
  confidence: Confidence;
  /** The single leading venue, or null when there is none or several lead together. */
  leader: ExchangeType | null;
  /** Every venue that is never behind another one (two or more means they move together). */
  leaders: ExchangeType[];
  /** The other venues and how far behind the leaders they typically are. */
  followers: FollowerLag[];
  /**
   * How well one consistent ordering of the venues explains all the pairwise delays (ms, weighted).
   * Small: the pairs agree. Large: they contradict each other, so each delay is only approximate.
   * null when there was nothing to fit.
   */
  fitErrorMs: number | null;
}

export interface LeadLagOverview {
  symbol: string;
  generatedAt: number;
  windowSec: number;
  binMs: number;
  feeds: VenueFeedHealth[];
  pairs: PairLeadLag[];
  leaderboard: LeaderboardEntry[];
  verdict: Verdict;
  /** Plain-language caveats that apply to this reading. */
  notes: string[];
}

/** Aligned time series for charts. Arrays share `t`; null where a venue has no fresh price. */
export interface ChartSeries {
  symbol: string;
  generatedAt: number;
  windowSec: number;
  binMs: number;
  t: number[];
  venues: Partial<
    Record<
      ExchangeType,
      {
        /** Mid price in basis points relative to the common starting level. */
        rebasedBps: Array<number | null>;
        /** Mid price in basis points relative to the cross-venue average at the same instant. */
        deviationBps: Array<number | null>;
        spreadBps: Array<number | null>;
      }
    >
  >;
}

export interface FollowParams {
  leader: ExchangeType;
  follower: ExchangeType;
  /** The leader must move at least this many basis points... */
  thresholdBps: number;
  /** ...within this time, to count as a micro-trend. */
  triggerWindowMs: number;
  /** Our reaction plus order latency between the trigger and the follower entry. */
  latencyMs: number;
  holdMs: number;
  /** Taker fee on the follower venue, charged on entry and again on exit. */
  feeBpsPerSide: number;
  windowSec: number;
}

export type FollowOutcome = 'traded' | 'caught-up' | 'no-data';

export interface FollowEvent {
  t: number;
  direction: 'up' | 'down';
  leaderMoveBps: number;
  /** How much of the leader's move the follower had already made when we would have entered. */
  followerCaughtUpPct: number | null;
  outcome: FollowOutcome;
  grossBps: number | null;
  netBps: number | null;
  /** Time for the follower to cover half of the leader's move, if it did within the look-ahead. */
  responseMs: number | null;
}

export interface FollowStats {
  detected: number;
  traded: number;
  caughtUp: number;
  noData: number;
  winRateGross: number | null;
  winRateNet: number | null;
  meanGrossBps: number | null;
  medianGrossBps: number | null;
  meanNetBps: number | null;
  totalNetBps: number | null;
  /** The per-side fee at which the average trade would break even. */
  breakEvenFeeBpsPerSide: number | null;
  medianResponseMs: number | null;
}

export interface FollowDecayPoint {
  holdMs: number;
  meanGrossBps: number | null;
  n: number;
}

export interface FollowHistogramBin {
  fromBps: number;
  toBps: number;
  count: number;
}

export interface FollowVerdict {
  kind: 'edge' | 'fees-dominate' | 'no-edge' | 'insufficient';
  headline: string;
  detail: string;
}

export interface FollowStudy {
  params: FollowParams;
  generatedAt: number;
  stats: FollowStats;
  /** Mean gross edge by how long the position is held. Shows where the lead-lag edge peaks and fades. */
  decay: FollowDecayPoint[];
  /** Distribution of net result per traded event. */
  histogram: FollowHistogramBin[];
  /** Most recent events, newest first. */
  events: FollowEvent[];
  /** True only when the follower is a venue this platform can place orders on (Binance). */
  executableHere: boolean;
  verdict: FollowVerdict;
  notes: string[];
}
