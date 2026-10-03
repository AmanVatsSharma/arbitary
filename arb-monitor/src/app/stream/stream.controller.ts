import { Controller, Get, Sse } from '@nestjs/common';
import { interval, map, merge, Observable, of } from 'rxjs';
import {
  HeartbeatPayload,
  MarketSnapshot,
} from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { LatencyService } from '../latency-checker/latency.service';
import { MarketStreamService } from '../market/market-stream.service';
import { MultiExchangeQuotesService } from '../quotes/multi-exchange-quotes.service';

/** Nest SSE wire shape: `type` becomes the event name, `data` is JSON-encoded. */
export interface SseEvent<T = unknown> {
  type: string;
  data: T;
}

/**
 * Single multiplexed SSE channel for the arbitrage terminal. On connect the
 * client receives a full `snapshot`, then incremental `quotes` (prices,
 * routes, session series/events/stats) and `latency` events as they happen,
 * plus a periodic `heartbeat` for staleness detection.
 */
@Controller('stream')
export class StreamController {
  constructor(
    private readonly market: MarketStreamService,
    private readonly latency: LatencyService,
    private readonly quotes: MultiExchangeQuotesService,
  ) {}

  @Sse('market')
  marketStream(): Observable<SseEvent> {
    const snapshot$: Observable<SseEvent<MarketSnapshot>> = of(
      this.buildSnapshot(),
    ).pipe(map((data) => ({ type: 'snapshot', data })));

    const quotes$ = this.quotes.quotes$.pipe(
      map((data) => ({ type: 'quotes', data })),
    );

    const latency$ = this.latency.updates$.pipe(
      map(() => ({ type: 'latency', data: this.latency.getPayload() })),
    );

    const heartbeat$ = interval(appConfig.heartbeatIntervalMs).pipe(
      map(() => ({
        type: 'heartbeat',
        data: this.heartbeatPayload(),
      })),
    );

    return merge(snapshot$, quotes$, latency$, heartbeat$);
  }

  /** Liveness/status for the feed without opening an event stream. */
  @Get('status')
  status() {
    return {
      feed: this.market.getFeedInfo(),
      quotes: this.quotes.getSnapshot(),
      latencySummary: this.latency.getSummary(),
    };
  }

  private buildSnapshot(): MarketSnapshot {
    return {
      serverTime: new Date().toISOString(),
      feed: this.market.getFeedInfo(),
      quotes: this.quotes.getSnapshot(),
      latency: this.latency.getPayload(),
    };
  }

  private heartbeatPayload(): HeartbeatPayload {
    return {
      serverTime: new Date().toISOString(),
      feed: this.market.getFeedInfo(),
    };
  }
}
