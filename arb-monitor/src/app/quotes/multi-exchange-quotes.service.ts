import {
  Injectable,
  Logger,
  OnModuleDestroy,
  OnModuleInit,
} from '@nestjs/common';
import { Subject, Subscription } from 'rxjs';
import {
  ArbOpportunity,
  ExchangeQuote,
  ExchangeType,
  NetPctSample,
  OpportunityEvent,
  QuotesPayload,
  RouteStat,
} from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { MarketStreamService } from '../market/market-stream.service';
import { ArbitrageService } from './arbitrage.service';
import { publishQuotes } from '../../sse-server';

/** Rolling series length (~10 minutes at the default 2s cadence). */
const MAX_SERIES = 300;
/** Recent net-positive detections kept for the live log. */
const MAX_EVENTS = 50;
/** Suppress repeat events for the same route within this window (ms). */
const EVENT_DEDUPE_MS = 5_000;

/** Per-exchange REST ticker endpoints for the tracked pair. */
function restEndpoints(): { exchange: ExchangeType; url: string }[] {
  const pair = `${appConfig.baseAsset}-${appConfig.quoteAsset}`;
  const joined = `${appConfig.baseAsset}${appConfig.quoteAsset}`;
  return [
    {
      exchange: 'okx',
      url: `https://www.okx.com/api/v5/market/ticker?instId=${pair}`,
    },
    {
      exchange: 'kucoin',
      url: `https://api.kucoin.com/api/v1/market/orderbook/level1?symbol=${pair}`,
    },
    {
      exchange: 'mexc',
      url: `https://api.mexc.com/api/v3/ticker/bookTicker?symbol=${joined}`,
    },
  ];
}

/** Normalized response shapes of the three REST endpoints. */
interface OkxTicker {
  data: { bidPx: string; askPx: string; last: string }[];
}
interface KucoinTicker {
  data: { bestBid: string; bestAsk: string; price: string };
}
interface MexcBookTicker {
  bidPrice: string;
  askPrice: string;
}

/**
 * Maintains the latest two-sided price for the tracked pair on every
 * exchange and re-publishes a combined payload (quotes + arbitrage
 * opportunities) on every update.
 *
 * Binance rides the existing WebSocket stream (rtt = push delay); OKX,
 * KuCoin and MEXC are polled concurrently — each response's round-trip time
 * doubles as that exchange's order-path latency estimate.
 */
@Injectable()
export class MultiExchangeQuotesService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(MultiExchangeQuotesService.name);
  private readonly quotes = new Map<ExchangeType, ExchangeQuote>();
  /** Emits the combined quotes + opportunities payload on every update. */
  readonly quotes$ = new Subject<QuotesPayload>();
  private timer: ReturnType<typeof setInterval> | null = null;
  private binanceSub: Subscription | null = null;
  private polling = false;

  /** Session trackers surfaced in QuotesPayload. */
  private series: NetPctSample[] = [];
  private events: OpportunityEvent[] = [];
  private readonly routeStats = new Map<string, RouteStat>();
  private readonly lastEventAt = new Map<string, number>();

  constructor(
    private readonly market: MarketStreamService,
    private readonly arbitrage: ArbitrageService,
  ) {}

  onModuleInit(): void {
    // Binance: WS stream drives updates; seed from the current snapshot.
    const seed = this.market.getTickerSnapshot();
    if (seed && seed.bidPrice > 0 && seed.askPrice > 0) {
      this.setBinanceQuote(seed.bidPrice, seed.askPrice, seed.lastPrice, null);
    }
    this.binanceSub = this.market.ticker$.subscribe((t) => {
      if (t.bidPrice > 0 && t.askPrice > 0) {
        // Push delay = local receive time minus exchange event time.
        const pushDelay =
          t.eventTime && t.receivedAt ? Math.max(0, t.receivedAt - t.eventTime) : null;
        this.setBinanceQuote(t.bidPrice, t.askPrice, t.lastPrice, pushDelay);
        this.emit();
      }
    });

    void this.poll();
    this.timer = setInterval(
      () => void this.poll(),
      appConfig.quotesPollIntervalMs,
    );
    (this.timer as { unref?: () => void }).unref?.();
    this.logger.log(
      `Cross-exchange quotes for ${this.baseSymbolLabel()} every ${appConfig.quotesPollIntervalMs}ms`,
    );
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.binanceSub?.unsubscribe();
    this.quotes$.complete();
  }

  private baseSymbolLabel(): string {
    return `${appConfig.baseAsset}/${appConfig.quoteAsset}`;
  }

  private setBinanceQuote(
    bid: number,
    ask: number,
    last: number,
    pushDelayMs: number | null,
  ): void {
    this.quotes.set('binance', {
      exchange: 'binance',
      symbol: `${appConfig.baseAsset}${appConfig.quoteAsset}`,
      bid,
      ask,
      last,
      rttMs: pushDelayMs,
      source: 'ws',
      receivedAt: Date.now(),
    });
  }

  /** One concurrent polling cycle across the REST exchanges. */
  private async poll(): Promise<void> {
    if (this.polling) return; // never stack slow cycles
    this.polling = true;
    try {
      await Promise.allSettled(
        restEndpoints().map((target) => this.fetchQuote(target.exchange, target.url)),
      );
    } finally {
      this.polling = false;
    }
    this.emit();
  }

  private async fetchQuote(exchange: ExchangeType, url: string): Promise<void> {
    const start = performance.now();
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), appConfig.quoteTimeoutMs);
    try {
      const res = await fetch(url, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
        cache: 'no-store',
      } as RequestInit);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const json = (await res.json()) as unknown;
      const rtt = Math.max(0, Math.round(performance.now() - start));
      const quote = this.parseQuote(exchange, json, rtt);
      if (!quote) throw new Error('unexpected payload');
      this.quotes.set(exchange, quote);
    } catch {
      // Keep the previous quote; staleness handling excludes it from
      // arbitrage math once it ages out.
      this.logger.debug(`Quote fetch failed for ${exchange}`);
    } finally {
      clearTimeout(timeout);
    }
  }

  private parseQuote(
    exchange: ExchangeType,
    json: unknown,
    rtt: number,
  ): ExchangeQuote | null {
    const receivedAt = Date.now();
    const symbol = `${appConfig.baseAsset}${appConfig.quoteAsset}`;
    if (exchange === 'okx') {
      const d = (json as OkxTicker).data?.[0];
      if (!d) return null;
      return {
        exchange,
        symbol: `${appConfig.baseAsset}-${appConfig.quoteAsset}`,
        bid: parseFloat(d.bidPx),
        ask: parseFloat(d.askPx),
        last: parseFloat(d.last),
        rttMs: rtt,
        source: 'rest',
        receivedAt,
      };
    }
    if (exchange === 'kucoin') {
      const d = (json as KucoinTicker).data;
      if (!d) return null;
      return {
        exchange,
        symbol: `${appConfig.baseAsset}-${appConfig.quoteAsset}`,
        bid: parseFloat(d.bestBid),
        ask: parseFloat(d.bestAsk),
        last: parseFloat(d.price),
        rttMs: rtt,
        source: 'rest',
        receivedAt,
      };
    }
    if (exchange === 'mexc') {
      const d = json as MexcBookTicker;
      if (!d?.bidPrice) return null;
      return {
        exchange,
        symbol,
        bid: parseFloat(d.bidPrice),
        ask: parseFloat(d.askPrice),
        last: null, // bookTicker carries no last price
        rttMs: rtt,
        source: 'rest',
        receivedAt,
      };
    }
    return null;
  }

  private emit(): void {
    const payload = this.getSnapshot();
    this.quotes$.next(payload);
    publishQuotes(payload);
  }

  getSnapshot(): QuotesPayload {
    const opportunities = this.arbitrage.compute(this.quotes);
    this.trackSession(opportunities);
    return {
      serverTime: new Date().toISOString(),
      baseSymbol: this.baseSymbolLabel(),
      quotes: [...this.quotes.values()],
      opportunities,
      series: this.series,
      events: this.events,
      routeStats: [...this.routeStats.values()],
    };
  }

  /**
   * Maintains the session series (best net %), the net-positive event log
   * and per-route aggregates. Called on every payload build; cheap O(routes).
   */
  private trackSession(opportunities: ArbOpportunity[]): void {
    const now = Date.now();
    const best = opportunities[0];
    this.series.push({ t: now, v: best ? best.netPct : 0 });
    if (this.series.length > MAX_SERIES) {
      this.series = this.series.slice(-MAX_SERIES);
    }

    for (const o of opportunities) {
      const key = `${o.buyExchange}>${o.sellExchange}`;
      let stat = this.routeStats.get(key);
      if (!stat) {
        stat = {
          buyExchange: o.buyExchange,
          sellExchange: o.sellExchange,
          samples: 0,
          positiveSamples: 0,
          maxNetPct: -Infinity,
          avgNetPct: 0,
        };
        this.routeStats.set(key, stat);
      }
      stat.samples += 1;
      if (o.netPct > 0) stat.positiveSamples += 1;
      if (o.netPct > stat.maxNetPct) stat.maxNetPct = o.netPct;
      // Rolling average without keeping raw samples.
      stat.avgNetPct =
        stat.samples === 1
          ? o.netPct
          : stat.avgNetPct + (o.netPct - stat.avgNetPct) / stat.samples;

      if (
        o.netPct > 0 &&
        now - (this.lastEventAt.get(key) ?? 0) > EVENT_DEDUPE_MS
      ) {
        this.lastEventAt.set(key, now);
        this.events.push({
          t: now,
          buyExchange: o.buyExchange,
          sellExchange: o.sellExchange,
          buyPrice: o.buyPrice,
          sellPrice: o.sellPrice,
          grossPct: o.grossPct,
          netPct: o.netPct,
        });
        if (this.events.length > MAX_EVENTS) {
          this.events = this.events.slice(-MAX_EVENTS);
        }
      }
    }
  }
}
