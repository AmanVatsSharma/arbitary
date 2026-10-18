import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import type { CandleSeries, ChartInterval, DepthSnapshot, ExchangeType, TradeTape } from '@arb-monitor/shared-types';
import { getPublicJson } from '../common/public-json';
import { candlesUrl, depthUrl, EXCHANGE_LABEL, PARSE_CANDLES, PARSE_DEPTH, PARSE_TRADES, tradesUrl } from './endpoints';

export const MARKETDATA_OPTIONS = 'MARKETDATA_OPTIONS';

export interface MarketDataOptions {
  fetchFn: typeof fetch;
  now: () => number;
  enabled: boolean;
  /** Most uncached upstream calls per exchange per second; beyond it a cached copy is served, else a 429. */
  callsPerSecond: number;
  timeoutMs: number;
  /** How old a copy may be and still be served, marked stale, when the exchange fails. */
  staleServeMs: number;
  /** Most answers kept; the oldest are dropped first. */
  maxEntries: number;
}

export class MarketDataDisabledError extends Error {
  constructor() {
    super('Market data is switched off on this server.');
    this.name = 'MarketDataDisabledError';
  }
}

/** The exchange could not be read and there is no recent copy to show. The message names the exchange. */
export class MarketDataUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'MarketDataUnavailableError';
  }
}

/** The server is already reading this exchange as often as it allows itself to and has nothing cached to answer with. */
export class MarketDataBusyError extends Error {
  constructor(exchange: ExchangeType) {
    super(`${EXCHANGE_LABEL[exchange]} market data is being read as often as allowed; try again in a moment.`);
    this.name = 'MarketDataBusyError';
  }
}

/** How long each kind of answer is reused. Older history never changes, so it is kept longest. */
const TTL = { latestCandles: 1_000, olderCandles: 300_000, depth: 1_000, trades: 1_500 } as const;

interface Entry {
  value: { at: number; stale: boolean };
  /** When the copy stops being fresh. */
  expires: number;
}

/**
 * Candles, order books and recent trades from the exchanges' public endpoints, for the chart. Public data, no keys.
 * The server is shared, so every answer is cached (any number of open terminals cost one upstream call per key per
 * TTL), concurrent requests for the same thing share one call, each exchange has a per-second budget, and a failing
 * exchange is covered by its last good copy for a short while, marked stale.
 */
@Injectable()
export class MarketDataService {
  private readonly logger = new Logger(MarketDataService.name);
  private readonly opts: MarketDataOptions;
  private readonly cache = new Map<string, Entry>();
  private readonly inflight = new Map<string, Promise<unknown>>();
  private readonly calls = new Map<ExchangeType, number[]>();
  private readonly lastError = new Map<ExchangeType, string>();

  constructor(@Optional() @Inject(MARKETDATA_OPTIONS) options?: Partial<MarketDataOptions>) {
    this.opts = {
      fetchFn: options?.fetchFn ?? fetch,
      now: options?.now ?? Date.now,
      enabled: options?.enabled ?? process.env.MARKETDATA_ENABLED !== 'false',
      callsPerSecond: options?.callsPerSecond ?? 10,
      timeoutMs: options?.timeoutMs ?? 10_000,
      staleServeMs: options?.staleServeMs ?? 30_000,
      maxEntries: options?.maxEntries ?? 300,
    };
  }

  candles(p: { exchange: ExchangeType; symbol: string; interval: ChartInterval; limit: number; before?: number }): Promise<CandleSeries> {
    const key = `c|${p.exchange}|${p.symbol}|${p.interval}|${p.limit}|${p.before ?? 'latest'}`;
    return this.serve(key, p.before === undefined ? TTL.latestCandles : TTL.olderCandles, p.exchange, async () => {
      const url = candlesUrl(p.exchange, p.symbol, p.interval, p.limit, p.before, this.opts.now());
      const body = await this.get(p.exchange, url);
      return { exchange: p.exchange, symbol: p.symbol, interval: p.interval, candles: PARSE_CANDLES[p.exchange](body).slice(-p.limit), stale: false, at: this.opts.now() };
    });
  }

  /** `fresh` skips the cache read (the answer still refreshes the cache and still counts against the exchange's budget). */
  depth(p: { exchange: ExchangeType; symbol: string; levels: number; fresh?: boolean }): Promise<DepthSnapshot> {
    const key = `d|${p.exchange}|${p.symbol}|${p.levels}`;
    return this.serve(
      key,
      TTL.depth,
      p.exchange,
      async () => {
        const body = await this.get(p.exchange, depthUrl(p.exchange, p.symbol, p.levels));
        const book = PARSE_DEPTH[p.exchange](body);
        return { exchange: p.exchange, symbol: p.symbol, bids: book.bids.slice(0, p.levels), asks: book.asks.slice(0, p.levels), stale: false, at: this.opts.now() };
      },
      p.fresh === true,
    );
  }

  trades(p: { exchange: ExchangeType; symbol: string; limit: number }): Promise<TradeTape> {
    const key = `t|${p.exchange}|${p.symbol}|${p.limit}`;
    return this.serve(key, TTL.trades, p.exchange, async () => {
      const body = await this.get(p.exchange, tradesUrl(p.exchange, p.symbol, p.limit));
      return { exchange: p.exchange, symbol: p.symbol, trades: PARSE_TRADES[p.exchange](body).slice(0, p.limit), stale: false, at: this.opts.now() };
    });
  }

  // ---------------------------------------------------------------- internals

  private get(exchange: ExchangeType, url: string): Promise<unknown> {
    return getPublicJson(this.opts.fetchFn, EXCHANGE_LABEL[exchange], url, this.opts.timeoutMs);
  }

  /** One answer, from cache when fresh, from the exchange otherwise, from a recent stale copy when that fails. */
  private async serve<T extends { at: number; stale: boolean }>(
    key: string,
    ttlMs: number,
    exchange: ExchangeType,
    load: () => Promise<T>,
    fresh = false,
  ): Promise<T> {
    if (!this.opts.enabled) throw new MarketDataDisabledError();
    const now = this.opts.now();
    const hit = this.cache.get(key);
    if (!fresh && hit && now < hit.expires) return this.copy(hit.value as T, false);

    const usable = hit && now - hit.value.at <= this.opts.staleServeMs ? (hit.value as T) : null;
    // Whoever shares a call that fails gets what its owner would: the recent stale copy, or the typed error.
    const failed = (err: unknown): T => {
      if (usable) return this.copy(usable, true);
      throw new MarketDataUnavailableError(String((err as Error)?.message ?? err));
    };

    // A call already in the air was started before this caller asked, so a fresh read must not share it.
    const flightKey = fresh ? `${key}|fresh` : key;
    const running = this.inflight.get(flightKey);
    if (running) {
      try {
        return this.copy((await running) as T, false);
      } catch (err) {
        return failed(err);
      }
    }

    if (!this.withinBudget(exchange)) {
      if (usable) return this.copy(usable, true);
      throw new MarketDataBusyError(exchange);
    }

    const call = load();
    this.inflight.set(flightKey, call);
    try {
      const value = await call;
      this.remember(key, value, now + ttlMs);
      this.lastError.delete(exchange);
      return this.copy(value, false);
    } catch (err) {
      const message = String((err as Error)?.message ?? err);
      if (this.lastError.get(exchange) !== message) this.logger.warn(`${exchange}: ${message}`);
      this.lastError.set(exchange, message);
      return failed(err);
    } finally {
      this.inflight.delete(flightKey);
    }
  }

  /** True, and counts the call, when the exchange has not yet used its calls for the last second. */
  private withinBudget(exchange: ExchangeType): boolean {
    const now = this.opts.now();
    const recent = (this.calls.get(exchange) ?? []).filter((t) => now - t < 1_000);
    if (recent.length >= this.opts.callsPerSecond) {
      this.calls.set(exchange, recent);
      return false;
    }
    recent.push(now);
    this.calls.set(exchange, recent);
    return true;
  }

  private remember(key: string, value: { at: number; stale: boolean }, expires: number): void {
    this.cache.delete(key); // re-inserting moves it to the newest position
    this.cache.set(key, { value, expires });
    while (this.cache.size > this.opts.maxEntries) {
      const oldest = this.cache.keys().next().value;
      if (oldest === undefined) break;
      this.cache.delete(oldest);
    }
  }

  /** A shallow copy with the stale flag set, and its arrays copied, so no caller can change what another receives. */
  private copy<T extends { at: number; stale: boolean }>(value: T, stale: boolean): T {
    const out: Record<string, unknown> = { ...value, stale };
    for (const [k, v] of Object.entries(out)) if (Array.isArray(v)) out[k] = v.map((x) => (Array.isArray(x) ? [...x] : typeof x === 'object' && x !== null ? { ...x } : x));
    return out as unknown as T;
  }
}
