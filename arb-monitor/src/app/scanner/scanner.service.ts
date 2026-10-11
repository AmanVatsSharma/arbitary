import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import type { ExchangeType, ScanOpportunity, ScanResult, ScannerStatus, ShadowPayload, ShadowRecord } from '@arb-monitor/shared-types';
import { appConfig, EXCHANGE_PROBE_TARGETS } from '../config';
import { DatabaseService } from '../database/database.service';
import { InstrumentsService } from '../instruments/instruments.service';
import { LatencyService } from '../latency-checker/latency.service';
import { MarketDataService } from '../marketdata/marketdata.service';
import type { ArbitrageSettingsService } from '../trader/settings.service';
import { ARBITRAGE_SETTINGS } from '../trader/tokens';
import { sizeFromBooks } from './depth';
import { scanQuotes, type ScanQuote } from './scan';
import { ShadowTracker, summarizeShadow } from './shadow';

export const SCANNER_OPTIONS = 'SCANNER_OPTIONS';

export interface ScannerOptions {
  enabled: boolean;
  intervalMs: number;
  now: () => number;
  feeBps: Record<ExchangeType, number>;
  maxAgeMs: number;
  minVolumeUsd: number;
  maxGrossBps: number;
  maxSpreadBps: number;
  maxNotionalUsd: number;
  depthCandidates: number;
}

export interface OpportunityQuery {
  limit: number;
  minNetBps: number;
  includeFlagged: boolean;
}

/** How many scan results are kept for the API, and how many closed shadow records are kept in memory. */
const KEEP_ITEMS = 500;
const KEEP_RECENT = 500;
const WINDOW_HOURS = 24;
const BOOK_LEVELS = 20;

/**
 * The arbitrage scanner: every few seconds it looks at the latest top-of-book prices of every USDT symbol on the four
 * exchanges (from the instruments snapshot), finds for each the best buy-here-sell-there pair after taker fees, reads
 * the order books of the profitable ones to size them, and follows every gap that opens as a shadow record. It is
 * read-only: public prices only, no keys, no orders. Kill switch: SCANNER_ENABLED=false.
 */
@Injectable()
export class ScannerService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(ScannerService.name);
  private readonly opts: ScannerOptions;
  private readonly tracker: ShadowTracker;
  private latest: ScanResult = { at: 0, symbolsScanned: 0, profitableNow: 0, items: [] };
  private lastScanAt: number | null = null;
  private recent: ShadowRecord[] = [];
  private inflight: Promise<void> | null = null;
  private timer: NodeJS.Timeout | null = null;
  private seq = 0;

  constructor(
    private readonly instruments: InstrumentsService,
    private readonly marketData: MarketDataService,
    private readonly db: DatabaseService,
    @Optional() private readonly latency?: LatencyService,
    @Optional() @Inject(SCANNER_OPTIONS) options?: Partial<ScannerOptions>,
    @Optional() @Inject(ARBITRAGE_SETTINGS) private readonly settings?: ArbitrageSettingsService,
  ) {
    this.opts = {
      enabled: appConfig.scannerEnabled,
      intervalMs: appConfig.scannerIntervalMs,
      now: Date.now,
      feeBps: appConfig.takerFeeBps,
      maxAgeMs: appConfig.scannerMaxAgeMs,
      minVolumeUsd: appConfig.scannerMinVolumeUsd,
      maxGrossBps: appConfig.scannerMaxGrossBps,
      maxSpreadBps: appConfig.scannerMaxSpreadBps,
      maxNotionalUsd: appConfig.scannerMaxNotionalUsd,
      depthCandidates: appConfig.scannerDepthCandidates,
      ...options,
    };
    const startedAt = this.opts.now();
    this.tracker = new ShadowTracker({ openAtNetBps: 0, closeBelowNetBps: -1 }, () => `sh-${startedAt.toString(36)}-${(++this.seq).toString(36)}`);
  }

  async onModuleInit(): Promise<void> {
    if (!this.opts.enabled) {
      this.logger.log('Arbitrage scanner is switched off (SCANNER_ENABLED=false).');
      return;
    }
    try {
      this.recent = await this.db.loadShadow(this.opts.now() - WINDOW_HOURS * 3_600_000, KEEP_RECENT);
    } catch (err) {
      this.logger.warn(`Could not load earlier shadow records: ${(err as Error).message}`);
    }
    this.timer = setInterval(() => void this.scan(), this.opts.intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  /** One scan. A scan started while another is running shares it. */
  scan(): Promise<void> {
    if (!this.opts.enabled) return Promise.resolve();
    this.inflight ??= this.run()
      .catch((err) => this.logger.warn(`Scan failed: ${(err as Error).message}`))
      .finally(() => {
        this.inflight = null;
      });
    return this.inflight;
  }

  private async run(): Promise<void> {
    const now = this.opts.now();
    const quotes: ScanQuote[] = [];
    for (const target of EXCHANGE_PROBE_TARGETS) {
      for (const i of this.instruments.all(target.exchange)) {
        if (i.bid === null || i.ask === null || i.ageMs === null) continue;
        quotes.push({ exchange: target.exchange, symbol: i.symbol, base: i.base, bid: i.bid, ask: i.ask, volume24hUsd: i.volume24hUsd, ageMs: i.ageMs });
      }
    }
    const eff = this.effective();
    const scan = scanQuotes(quotes, {
      feeBps: eff.feeBps,
      maxAgeMs: this.opts.maxAgeMs,
      minVolumeUsd: eff.minVolumeUsd,
      maxGrossBps: eff.maxGrossBps,
      maxSpreadBps: eff.maxSpreadBps,
    });

    // Only the clean, profitable few get their order books read: that is where the size and profit are worth knowing.
    const candidates = scan.items.filter((i) => i.flags.length === 0 && i.netBps > 0).slice(0, this.opts.depthCandidates);
    await Promise.all(candidates.map((c) => this.size(c, now)));

    const { closed } = this.tracker.update(scan.items, now, (ex) => this.rtt(ex));
    for (const rec of closed) {
      this.recent.unshift(rec);
      void this.db.saveShadow(rec).catch((err: Error) => this.logger.warn(`Could not save a shadow record: ${err.message}`));
    }
    if (this.recent.length > KEEP_RECENT) this.recent.length = KEEP_RECENT;

    this.latest = { at: now, symbolsScanned: scan.symbolsScanned, profitableNow: scan.profitableNow, items: scan.items.slice(0, KEEP_ITEMS) };
    this.lastScanAt = now;
  }

  private async size(c: ScanOpportunity, now: number): Promise<void> {
    try {
      const [buyBook, sellBook] = await Promise.all([
        this.marketData.depth({ exchange: c.buyExchange, symbol: c.symbol, levels: BOOK_LEVELS }),
        this.marketData.depth({ exchange: c.sellExchange, symbol: c.symbol, levels: BOOK_LEVELS }),
      ]);
      const fees = this.effective().feeBps;
      c.sizing = sizeFromBooks(buyBook.asks, sellBook.bids, fees[c.buyExchange], fees[c.sellExchange], this.opts.maxNotionalUsd, now);
    } catch {
      c.sizing = null; // the books were not available (busy, an exchange error): the gap is still listed, unsized
    }
  }

  /** The fees and thresholds in force: the editable settings when there are some, else what the server was started with. */
  private effective(): Pick<ScannerOptions, 'feeBps' | 'minVolumeUsd' | 'maxGrossBps' | 'maxSpreadBps'> {
    const live = this.settings?.get().scanner;
    return live ?? { feeBps: this.opts.feeBps, minVolumeUsd: this.opts.minVolumeUsd, maxGrossBps: this.opts.maxGrossBps, maxSpreadBps: this.opts.maxSpreadBps };
  }

  /** The delay an order to this exchange would face, from the latency probe; null when it has not answered. */
  private rtt(exchange: ExchangeType): number | null {
    const m = this.latency?.getLatest().find((x) => x.exchange === exchange);
    return m && m.latencyMs >= 0 ? Math.round(m.latencyMs) : null;
  }

  opportunities(q: OpportunityQuery): ScanResult {
    const items = this.latest.items.filter((i) => i.netBps >= q.minNetBps && (q.includeFlagged || i.flags.length === 0)).slice(0, q.limit);
    return { at: this.latest.at, symbolsScanned: this.latest.symbolsScanned, profitableNow: this.latest.profitableNow, items };
  }

  shadow(limit: number): ShadowPayload {
    const open = this.tracker.open().sort((a, b) => b.openedAt - a.openedAt);
    return {
      open,
      recent: this.recent.slice(0, limit),
      summary: summarizeShadow(this.recent, open, { scanIntervalMs: this.opts.intervalMs, windowHours: WINDOW_HOURS, now: this.opts.now() }),
    };
  }

  status(): ScannerStatus {
    const eff = this.effective();
    return {
      enabled: this.opts.enabled,
      lastScanAt: this.lastScanAt,
      scanIntervalMs: this.opts.intervalMs,
      feeBps: { ...eff.feeBps },
      limits: { maxGrossBps: eff.maxGrossBps, minVolumeUsd: eff.minVolumeUsd, maxSpreadBps: eff.maxSpreadBps, maxNotionalUsd: this.opts.maxNotionalUsd },
    };
  }
}
