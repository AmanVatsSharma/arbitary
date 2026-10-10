import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import type { ExchangeType, InstrumentFeedStatus, InstrumentInfo } from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { createSources } from './sources';
import { CatalogEntry, InstrumentSource, PriceRow, spreadBps } from './types';

export const INSTRUMENTS_OPTIONS = 'INSTRUMENTS_OPTIONS';

export interface InstrumentsOptions {
  sources: InstrumentSource[];
  now: () => number;
  enabled: boolean;
  priceIntervalMs: number;
  volumeIntervalMs: number;
  catalogIntervalMs: number;
}

export interface SearchParams {
  exchange: ExchangeType;
  q: string;
  limit: number;
}

type Kind = 'catalog' | 'prices' | 'volumes';

interface Stored {
  bid: number;
  ask: number;
  volume?: number;
  at: number;
}

interface ExchangeState {
  source: InstrumentSource;
  catalog: Map<string, CatalogEntry>;
  catalogLoaded: boolean;
  prices: Map<string, Stored>;
  volumes: Map<string, number>;
  lastCatalogAt: number | null;
  lastPriceAt: number | null;
  errors: Record<Kind, string | null>;
  inflight: Partial<Record<Kind, Promise<void>>>;
}

const MAX_LIMIT = 200;

/**
 * What exists and what it costs, for every USDT spot symbol on the four exchanges, from their public bulk
 * endpoints (no keys, no sockets). It never decides whether an order is allowed: that stays in the guardrail,
 * which only asks this service for a fresh reference quote, the symbol's liquidity and whether it is listed.
 */
@Injectable()
export class InstrumentsService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(InstrumentsService.name);
  private readonly opts: InstrumentsOptions;
  private readonly state = new Map<ExchangeType, ExchangeState>();
  private timers: NodeJS.Timeout[] = [];

  constructor(@Optional() @Inject(INSTRUMENTS_OPTIONS) options?: Partial<InstrumentsOptions>) {
    this.opts = {
      sources: options?.sources ?? createSources(),
      now: options?.now ?? Date.now,
      enabled: options?.enabled ?? process.env.INSTRUMENTS_ENABLED !== 'false',
      priceIntervalMs: options?.priceIntervalMs ?? appConfig.instrumentsPriceIntervalMs,
      volumeIntervalMs: options?.volumeIntervalMs ?? appConfig.instrumentsVolumeIntervalMs,
      catalogIntervalMs: options?.catalogIntervalMs ?? appConfig.instrumentsCatalogIntervalMs,
    };
    for (const source of this.opts.sources) {
      this.state.set(source.exchange, {
        source,
        catalog: new Map(),
        catalogLoaded: false,
        prices: new Map(),
        volumes: new Map(),
        lastCatalogAt: null,
        lastPriceAt: null,
        errors: { catalog: null, prices: null, volumes: null },
        inflight: {},
      });
    }
  }

  onModuleInit(): void {
    if (!this.opts.enabled) {
      this.logger.warn('Instruments disabled (INSTRUMENTS_ENABLED=false)');
      return;
    }
    void this.refreshCatalog();
    void this.refreshPrices();
    void this.refreshVolumes();
    const every = (ms: number, fn: () => Promise<void>) => {
      const timer = setInterval(() => void fn(), ms);
      timer.unref?.();
      this.timers.push(timer);
    };
    every(this.opts.catalogIntervalMs, () => this.refreshCatalog());
    every(this.opts.priceIntervalMs, () => this.refreshPrices());
    every(this.opts.volumeIntervalMs, () => this.refreshVolumes());
  }

  onModuleDestroy(): void {
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
  }

  // ------------------------------------------------------------ refreshing

  refreshCatalog(): Promise<void> {
    return this.refresh('catalog', async (s) => {
      const list = await s.source.fetchCatalog();
      s.catalog = new Map(list.map((c) => [c.symbol, c]));
      s.catalogLoaded = true;
      s.lastCatalogAt = this.opts.now();
    });
  }

  refreshPrices(): Promise<void> {
    return this.refresh('prices', async (s) => {
      const rows: PriceRow[] = await s.source.fetchPrices();
      const at = this.opts.now();
      s.prices = new Map(rows.map((r) => [r.symbol, { bid: r.bid, ask: r.ask, volume: r.volume24hUsd, at }]));
      s.lastPriceAt = at;
    });
  }

  refreshVolumes(): Promise<void> {
    return this.refresh('volumes', async (s) => {
      if (!s.source.fetchVolumes) return;
      s.volumes = await s.source.fetchVolumes();
    });
  }

  /** One in-flight call per exchange and kind, so a slow response never stacks; a failure only affects its own exchange. */
  private refresh(kind: Kind, run: (s: ExchangeState) => Promise<void>): Promise<void> {
    return Promise.all(
      [...this.state.values()].map((s) => {
        const running = s.inflight[kind];
        if (running) return running;
        const call = run(s)
          .then(() => {
            s.errors[kind] = null;
          })
          .catch((err) => {
            const message = String((err as Error)?.message ?? err);
            // A failing exchange is polled every few seconds: say so once, not on every poll (the shared pm2 logs
            // would grow by thousands of lines a day). A success clears the error, so the next failure logs again.
            if (s.errors[kind] !== message) this.logger.warn(`${s.source.exchange} ${kind}: ${message}`);
            s.errors[kind] = message;
          })
          .finally(() => {
            s.inflight[kind] = undefined;
          });
        s.inflight[kind] = call;
        return call;
      }),
    ).then(() => undefined);
  }

  // --------------------------------------------------------------- lookups

  get(exchange: ExchangeType, symbol: string): InstrumentInfo | null {
    const s = this.live(exchange);
    const entry = s?.catalog.get(symbol);
    return s && entry ? this.info(s, entry) : null;
  }

  /** Every listed symbol of an exchange with its latest price (for the arbitrage scanner); empty until the catalog has loaded. */
  all(exchange: ExchangeType): InstrumentInfo[] {
    const s = this.live(exchange);
    if (!s || !s.catalogLoaded) return [];
    return [...s.catalog.values()].map((entry) => this.info(s, entry));
  }

  listed(exchange: ExchangeType, symbol: string): boolean {
    const s = this.live(exchange);
    return !!s && s.catalogLoaded && s.catalog.has(symbol);
  }

  /** True once the exchange's catalog has loaded at least once; until then "not listed" would be a guess. */
  catalogReady(exchange: ExchangeType): boolean {
    return this.live(exchange)?.catalogLoaded === true;
  }

  /** Ranked by 24h volume (symbols without a volume last, then alphabetical). `q` matches a symbol or base-asset prefix. */
  search(params: SearchParams): InstrumentInfo[] {
    return this.searchPage(params).items;
  }

  /** Like `search`, plus how many symbols matched in total (for "showing N of M"). */
  searchPage({ exchange, q, limit }: SearchParams): { items: InstrumentInfo[]; total: number } {
    const s = this.live(exchange);
    if (!s) return { items: [], total: 0 };
    const needle = q.toUpperCase().replace(/[^A-Z0-9]/g, '');
    const cap = Math.min(MAX_LIMIT, Math.max(1, Math.floor(limit) || 1));
    const matches: InstrumentInfo[] = [];
    for (const entry of s.catalog.values()) {
      if (needle === '' || entry.symbol.startsWith(needle) || entry.base.startsWith(needle)) matches.push(this.info(s, entry));
    }
    matches.sort((a, b) => {
      const va = a.volume24hUsd ?? -1;
      const vb = b.volume24hUsd ?? -1;
      return vb - va || a.symbol.localeCompare(b.symbol);
    });
    return { items: matches.slice(0, cap), total: matches.length };
  }

  /** The best bid and ask of a listed symbol, only while the snapshot is no older than `maxAgeMs`; otherwise null. */
  referenceQuote(exchange: ExchangeType, symbol: string, maxAgeMs: number): { bid: number; ask: number } | null {
    const s = this.live(exchange);
    if (!s || !s.catalogLoaded || !s.catalog.has(symbol)) return null;
    const p = s.prices.get(symbol);
    if (!p || this.opts.now() - p.at > maxAgeMs) return null;
    return { bid: p.bid, ask: p.ask };
  }

  /** Spread and 24h volume for the thin-market rule; null when the symbol has never been priced. */
  liquidity(exchange: ExchangeType, symbol: string): { spreadBps: number | null; volume24hUsd: number | null } | null {
    const s = this.live(exchange);
    const p = s?.prices.get(symbol);
    if (!s || !p) return null;
    return { spreadBps: spreadBps(p.bid, p.ask), volume24hUsd: p.volume ?? s.volumes.get(symbol) ?? null };
  }

  status(): InstrumentFeedStatus[] {
    return [...this.state.values()].map((s) => ({
      exchange: s.source.exchange,
      catalogSize: s.catalog.size,
      lastCatalogAt: s.lastCatalogAt === null ? null : new Date(s.lastCatalogAt).toISOString(),
      lastPriceAt: s.lastPriceAt === null ? null : new Date(s.lastPriceAt).toISOString(),
      lastError: s.errors.catalog ?? s.errors.prices ?? s.errors.volumes,
    }));
  }

  // --------------------------------------------------------------- helpers

  /** The exchange's state, or undefined when the service is switched off or does not know the exchange. */
  private live(exchange: ExchangeType): ExchangeState | undefined {
    return this.opts.enabled ? this.state.get(exchange) : undefined;
  }

  private info(s: ExchangeState, entry: CatalogEntry): InstrumentInfo {
    const p = s.prices.get(entry.symbol);
    return {
      exchange: s.source.exchange,
      symbol: entry.symbol,
      base: entry.base,
      quote: 'USDT',
      bid: p ? p.bid : null,
      ask: p ? p.ask : null,
      spreadBps: p ? spreadBps(p.bid, p.ask) : null,
      volume24hUsd: p?.volume ?? s.volumes.get(entry.symbol) ?? null,
      ageMs: p ? this.opts.now() - p.at : null,
    };
  }
}
