import { HttpException, HttpStatus, Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type {
  ChartSeries,
  ExchangeType,
  FollowParams,
  FollowStudy,
  LeadLagOverview,
  VenueFeedHealth,
} from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { buildChartSeries } from './chart-series';
import { FeedConnection, FeedSpec } from './feed-connection';
import { buildFollowNotes, buildFollowVerdict } from './follow-verdict';
import { runFollowStudy } from './follow-study';
import { createFeedSpecs } from './feeds';
import { analyseVenues } from './leadlag';
import { nowMs, Tick, TickSeries, VENUE_LABEL, VENUES } from './tick';
import { TickStore } from './tick-store';

const STAMP_SAMPLES = 200;

const median = (xs: number[]): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = s.length >> 1;
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2;
};
const percentile = (xs: number[], p: number): number | null => {
  if (!xs.length) return null;
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.floor(p * s.length))];
};

/**
 * Cross-venue tick analytics: keeps a public best-bid/ask feed open to each venue, stores the
 * price changes with our receive time, and answers three questions from that one clock:
 * what do the venues' micro-trends look like (series), who shows them first (overview), and could
 * a follower have been traded profitably after fees (follow). Public data only, no credentials.
 */
@Injectable()
export class MicrostructureService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MicrostructureService.name);
  private readonly store = new TickStore();
  private readonly feeds = new Map<ExchangeType, FeedConnection>();
  private readonly stampLag = new Map<ExchangeType, number[]>();
  private readonly cache = new Map<string, { at: number; value: unknown }>();
  private readonly specs: Partial<Record<ExchangeType, FeedSpec>>;
  readonly symbol: string;

  /** Replaceable in tests. */
  clock: () => number = nowMs;

  constructor() {
    const instrument = { base: appConfig.baseAsset, quote: appConfig.quoteAsset };
    this.symbol = `${instrument.base}${instrument.quote}`;
    this.specs = createFeedSpecs(instrument);
  }

  onModuleInit(): void {
    if (process.env.MICROSTRUCTURE_ENABLED === 'false') {
      this.logger.warn('Microstructure feeds disabled (MICROSTRUCTURE_ENABLED=false)');
      return;
    }
    for (const venue of VENUES) {
      const conn = new FeedConnection({
        spec: this.specOf(venue),
        onTick: (t) => this.ingest(t),
        onStatus: (s) => this.logger.log(`${venue} market-data feed → ${s}`),
        onError: (m) => this.logger.warn(`${venue}: ${m}`),
      });
      this.feeds.set(venue, conn);
      conn.start();
    }
  }

  /** The feed definition of an exchange the analysis records. Only the four in VENUES have one (Bitget has none). */
  private specOf(venue: ExchangeType): FeedSpec {
    const spec = this.specs[venue];
    if (!spec) throw new Error(`No live feed is defined for ${venue}.`);
    return spec;
  }

  onModuleDestroy(): void {
    for (const f of this.feeds.values()) f.stop();
  }

  /** Public so tests and replay tools can feed ticks without sockets. */
  ingest(tick: Tick): void {
    this.store.push(tick);
    if (tick.exchangeTs !== undefined && (this.specOf(tick.venue).exchangeTsMeans ?? 'quote') === 'quote') {
      const ring = this.stampLag.get(tick.venue) ?? [];
      ring.push(tick.t - tick.exchangeTs);
      if (ring.length > STAMP_SAMPLES) ring.shift();
      this.stampLag.set(tick.venue, ring);
    }
  }

  /**
   * The best bid/ask of a venue for the order guardrail: the latest stored quote, but only while that
   * venue's feed is live and has delivered a message within `maxAgeMs`. The age is that of the last
   * MESSAGE, not the last stored tick: a quiet market stores no new tick, and its quote is still current.
   */
  referenceQuote(venue: ExchangeType, maxAgeMs: number): { bid: number; ask: number } | null {
    const feed = this.feeds.get(venue);
    const latest = this.store.latest(venue);
    if (!feed || !latest || feed.state !== 'live' || feed.lastMessageAt === null) return null;
    if (this.clock() - feed.lastMessageAt > maxAgeMs) return null;
    return { bid: latest.bid, ask: latest.ask };
  }

  /** Uncached computations allowed per second across all endpoints (the site is open and the server is shared). */
  private static readonly BUDGET_PER_SEC = 8;
  private tokens = MicrostructureService.BUDGET_PER_SEC;
  private lastRefill: number | null = null;

  private takeToken(now: number): boolean {
    const cap = MicrostructureService.BUDGET_PER_SEC;
    if (this.lastRefill !== null) {
      this.tokens = Math.min(cap, this.tokens + ((now - this.lastRefill) / 1000) * cap);
    }
    this.lastRefill = now;
    if (this.tokens < 1) return false;
    this.tokens -= 1;
    return true;
  }

  /**
   * Cache with a short TTL, plus a compute budget: when it is exhausted, the last result for the same
   * request is served (even if past its TTL), and only a request with nothing cached is refused.
   */
  private cached<T>(key: string, ttlMs: number, build: () => T): T {
    const now = this.clock();
    const hit = this.cache.get(key);
    if (hit && now - hit.at < ttlMs) return hit.value as T;
    if (!this.takeToken(now)) {
      if (hit) return hit.value as T;
      throw new HttpException(
        { code: 'busy', message: 'The analytics service is busy right now. Try again in a moment.' },
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }
    if (this.cache.size > 200) {
      for (const [k, v] of this.cache) if (now - v.at > 60_000) this.cache.delete(k);
    }
    const value = build();
    this.cache.set(key, { at: now, value });
    return value;
  }

  private window(windowSec: number, end: number): Partial<Record<ExchangeType, TickSeries>> {
    const out: Partial<Record<ExchangeType, TickSeries>> = {};
    for (const v of VENUES) out[v] = this.store.since(v, end - windowSec * 1000);
    return out;
  }

  /** Seconds of history held for the venue with the least, among venues that have any. */
  private availableSec(venues: ExchangeType[], end: number): number {
    const ages = venues.map((v) => this.store.oldestT(v)).filter((t): t is number => t !== null).map((t) => (end - t) / 1000);
    return ages.length ? Math.min(...ages) : 0;
  }

  private health(venue: ExchangeType, windowSec: number, end: number): VenueFeedHealth {
    const feed = this.feeds.get(venue);
    const spec = this.specOf(venue);
    const latest = this.store.latest(venue);
    const recent = this.store.since(venue, end - 60_000);
    const gaps: number[] = [];
    for (let i = 1; i < recent.t.length; i++) {
      if (recent.t[i] >= end - 60_000) gaps.push(recent.t[i] - recent.t[i - 1]);
    }
    const medianGap = median(gaps);
    const oldest = this.store.oldestT(venue);
    const span = oldest === null ? 0 : Math.min(windowSec, (end - oldest) / 1000);
    const ticks = this.store.countSince(venue, end - windowSec * 1000);
    const lag = this.stampLag.get(venue) ?? [];
    return {
      venue,
      state: feed?.state ?? 'down',
      messagesPerSec: round1(feed?.messagesPerSec() ?? 0),
      ticksPerSec: span > 0 ? round1(ticks / span) : 0,
      lastMessageAgeMs: feed?.lastMessageAt != null ? Math.round(end - feed.lastMessageAt) : null,
      medianGapMs: medianGap === null ? null : Math.round(medianGap),
      p95GapMs: gaps.length ? Math.round(percentile(gaps, 0.95) as number) : null,
      resolutionMs: medianGap === null && spec.cadenceFloorMs === undefined ? null : Math.round(Math.max(spec.cadenceFloorMs ?? 0, medianGap ?? 0)),
      exchangeStampLagMs: lag.length >= 5 ? Math.round(median(lag) as number) : null,
      spreadBps: latest ? round3(((latest.ask - latest.bid) / ((latest.ask + latest.bid) / 2)) * 1e4) : null,
      reconnects: feed?.reconnects ?? 0,
      channel: spec.channel,
    };
  }

  overview(windowSec: number, binMs: number): LeadLagOverview {
    return this.cached(`ov:${windowSec}:${binMs}`, 1_000, () => {
      const end = this.clock();
      const result = analyseVenues(this.window(windowSec, end), { endMs: end, windowSec, binMs });
      const feeds = VENUES.map((v) => this.health(v, windowSec, end));
      const available = this.availableSec(result.venues, end);

      const notes = [
        'Timing is measured at this server when each update arrives, so "first" includes each venue\'s network path to us. Results describe what a trader located here would see.',
      ];
      for (const f of feeds) {
        if (f.resolutionMs !== null && f.resolutionMs >= 90 && result.venues.includes(f.venue)) {
          notes.push(`${VENUE_LABEL[f.venue]} updates about every ${f.resolutionMs} ms, so differences smaller than that cannot be resolved for pairs that include it.`);
        }
      }
      if (result.venues.length > 0 && available < windowSec * 0.9) {
        notes.push(`Only ${Math.round(available)} s of history have been collected so far (${windowSec} s requested); the picture sharpens as the server keeps running.`);
      }
      const missing = VENUES.filter((v) => !result.venues.includes(v));
      if (missing.length) notes.push(`No data yet from ${missing.map((v) => VENUE_LABEL[v]).join(', ')}.`);

      return {
        symbol: this.symbol,
        generatedAt: Math.round(end),
        windowSec,
        binMs,
        feeds,
        pairs: result.pairs.map((p) => ({ ...p, curve: p.curve.map((c) => ({ lagMs: c.lagMs, corr: round3(c.corr) })) })),
        leaderboard: result.leaderboard,
        verdict: result.verdict,
        notes,
      } satisfies LeadLagOverview;
    });
  }

  series(windowSec: number, points: number): ChartSeries {
    return this.cached(`se:${windowSec}:${points}`, 400, () => {
      const end = this.clock();
      return buildChartSeries(this.window(windowSec, end), { symbol: this.symbol, endMs: end, windowSec, targetPoints: points });
    });
  }

  follow(params: FollowParams): FollowStudy {
    return this.cached(`fo:${JSON.stringify(params)}`, 1_000, () => {
      const end = this.clock();
      const since = end - params.windowSec * 1000;
      const r = runFollowStudy({
        endMs: end,
        windowSec: params.windowSec,
        leader: this.store.since(params.leader, since),
        follower: this.store.since(params.follower, since),
        params: {
          thresholdBps: params.thresholdBps,
          triggerWindowMs: params.triggerWindowMs,
          latencyMs: params.latencyMs,
          holdMs: params.holdMs,
          feeBpsPerSide: params.feeBpsPerSide,
        },
      });
      const available = this.availableSec([params.leader, params.follower], end);
      return {
        params,
        generatedAt: Math.round(end),
        stats: r.stats,
        decay: r.decay,
        histogram: r.histogram,
        events: [...r.events].reverse().slice(0, 60).map((e) => ({ ...e, t: Math.round(e.t) })),
        executableHere: params.follower === 'binance',
        verdict: buildFollowVerdict(r.stats, params),
        notes: buildFollowNotes(params, available),
      } satisfies FollowStudy;
    });
  }
}

const round1 = (v: number) => Math.round(v * 10) / 10;
const round3 = (v: number) => Math.round(v * 1000) / 1000;
