import { Inject, Injectable, Logger, OnModuleDestroy, OnModuleInit, Optional } from '@nestjs/common';
import type { ExchangeType, PairResult, ScanOpportunity, SkipReason, TraderCounters, TraderMode, TraderReadiness, TraderState, TraderSummary, TraderTrade } from '@arb-monitor/shared-types';
import { AuditService } from '../settings/audit.service';
import { DatabaseService } from '../database/database.service';
import { dailyWindowStart } from '../execution/daily-window';
import { ExecutionService } from '../execution/execution.service';
import { VenueRegistry } from '../execution/venues/venue-registry';
import { LatencyService } from '../latency-checker/latency.service';
import { MarketDataService } from '../marketdata/marketdata.service';
import { ScannerService } from '../scanner/scanner.service';
import { LimitsService } from '../settings/limits.service';
import { decide, type DecisionContext } from './decision';
import { noteOf, realizedProfit, statusOf } from './pnl';
import { countSince, haltReason, sumProfit, utcDayStart } from './risk';
import { ArbitrageSettingsService } from './settings.service';
import { describeSimulation, orderDelay, simulatePair } from './simulate';
import { VirtualLedger } from './virtual-ledger';

export const TRADER_OPTIONS = 'TRADER_OPTIONS';

export interface TraderOptions {
  now: () => number;
  intervalMs: number;
  /** AUTOTRADE_ENABLED=false switches the trader off for good on this server. */
  allowed: boolean;
  /** Waits; replaced in tests so the simulated order delay does not slow them down. */
  sleep: (ms: number) => Promise<void>;
}

/** Arming live trading needs at least two exchanges that can place orders. */
export class TraderNotReadyError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TraderNotReadyError';
  }
}

const EXCHANGES: ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];
const KEEP_TRADES = 1000;
const BOOK_LEVELS = 20;
const CANDIDATES_PER_TICK = 5;
const BALANCE_FRESH_MS = 10_000;
const HOUR_MS = 3_600_000;

type Balance = { asset: string; free: number; locked: number };
const keyOf = (o: Pick<ScanOpportunity, 'symbol' | 'buyExchange' | 'sellExchange'>): string => `${o.symbol}|${o.buyExchange}|${o.sellExchange}`;
const round8 = (n: number): number => Number(n.toFixed(8));

function messageOf(err: unknown): string {
  const e = err as { response?: { message?: string }; message?: string };
  return e?.response?.message ?? e?.message ?? String(err);
}

/**
 * The arbitrage auto-trader. Every couple of seconds, when it is on, it takes the scanner's best clean gaps, reads
 * both order books fresh, and decides (decision.ts) whether the gap still pays at the size the books allow.
 *  - `live` sends the pair through ExecutionService.placePair, the guarded two-leg path (limits, balances, rules,
 *    audit), with the automatic close if only one leg fills.
 *  - `dry_run` sends nothing but is held to everything live is: both exchanges must be connected and enabled, the
 *    accounts must be able to fund the trade (the real balances, with the simulated fills applied as they happen), the
 *    order limits apply, and the result is not the forecast: it waits the order delay, re-reads both books and fills
 *    the two market orders on them, so a gap that closed meanwhile is recorded as the loss it would have been.
 * It is off after every restart (live is never resumed), stops itself on a leftover position, repeated failures or the
 * day's loss limit (risk.ts), and AUTOTRADE_ENABLED=false switches it off for good.
 */
@Injectable()
export class TraderService implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(TraderService.name);
  private readonly opts: TraderOptions;
  private history: TraderTrade[] = []; // newest first
  private counters: TraderCounters = { considered: 0, traded: 0, skipped: {} };
  private armedSince: number | null = null;
  private haltedReason: string | null = null;
  private haltedAt: number | null = null;
  private lastDecision: TraderState['lastDecision'] = null;
  private readonly routes = new Map<string, { lastTradeAt: number; needsReset: boolean }>();
  private readonly balances = new Map<ExchangeType, { at: number; list: Balance[] | null }>();
  private readonly ledger = new VirtualLedger();
  private limitsWarned = false;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private seq = 0;
  private readonly startedAt: number;

  constructor(
    private readonly scanner: ScannerService,
    private readonly marketData: MarketDataService,
    private readonly execution: ExecutionService,
    private readonly registry: VenueRegistry,
    private readonly settings: ArbitrageSettingsService,
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    private readonly limits: LimitsService,
    @Optional() private readonly latency?: LatencyService,
    @Optional() @Inject(TRADER_OPTIONS) options?: Partial<TraderOptions>,
  ) {
    this.opts = {
      now: Date.now,
      intervalMs: 2000,
      allowed: process.env.AUTOTRADE_ENABLED?.toLowerCase() !== 'false',
      sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
      ...options,
    };
    this.startedAt = this.opts.now();
  }

  async onModuleInit(): Promise<void> {
    try {
      this.history = (await this.db.loadTrades(this.opts.now() - 24 * HOUR_MS, KEEP_TRADES)).slice(0, KEEP_TRADES);
    } catch (err) {
      this.logger.warn(`Could not load earlier trades: ${(err as Error).message}`);
    }
    if (this.settings.get().mode !== 'off') this.armedSince = this.opts.now();
    if (!this.opts.allowed) {
      this.logger.log('The auto-trader is switched off on this server (AUTOTRADE_ENABLED=false).');
      return;
    }
    this.timer = setInterval(() => void this.tick(), this.opts.intervalMs);
    this.timer.unref?.();
  }

  onModuleDestroy(): void {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
  }

  // ------------------------------------------------------------------ control

  /** Switches the mode. Turning it off always works; turning it on needs the server to allow it, and live needs two exchanges that can trade. */
  async setMode(mode: TraderMode, ip: string | null): Promise<void> {
    if (mode !== 'off' && !this.opts.allowed) throw new Error('Auto-trading is switched off on this server (AUTOTRADE_ENABLED=false).');
    if (mode === 'live') {
      await this.refreshBalances();
      const usable = this.settings.get().trader.allowedExchanges.filter((e) => this.ready(e));
      if (usable.length < 2) {
        throw new TraderNotReadyError(
          'Live trading needs at least two allowed exchanges that are connected and have orders switched on. Connect your keys in Settings and ask the server owner to enable the exchanges.',
        );
      }
    }
    const was = this.settings.get().mode;
    await this.settings.setMode(mode);
    if (mode !== 'off') {
      this.haltedReason = null;
      this.haltedAt = null;
      if (was !== mode) this.counters = { considered: 0, traded: 0, skipped: {} };
      this.armedSince = this.opts.now();
      this.routes.clear();
      this.ledger.reset(); // a dry run starts from the real balances every time it is armed
    } else {
      this.armedSince = null;
    }
    await this.audit.record({ ip, action: 'trader.mode', outcome: 'ok', detail: { mode, was } });
  }

  /** The stop button, and what the trader calls when it must stop itself. */
  async halt(reason: string): Promise<void> {
    await this.settings.setMode('off');
    this.armedSince = null;
    this.haltedReason = reason;
    this.haltedAt = this.opts.now();
    this.logger.warn(`Auto-trader stopped: ${reason}`);
    await this.audit.record({ ip: null, action: 'trader.halt', outcome: 'ok', detail: { reason } });
  }

  // -------------------------------------------------------------------- state

  state(): TraderState {
    const settings = this.settings.get();
    const mode = settings.mode;
    const now = this.opts.now();
    void this.refreshBalancesIfStale();
    return {
      mode,
      allowed: this.opts.allowed,
      armedSince: this.armedSince,
      haltedReason: this.haltedReason,
      haltedAt: this.haltedAt,
      settings,
      counters: { ...this.counters, skipped: { ...this.counters.skipped } },
      tradesLastHour: mode === 'off' ? 0 : countSince(this.history, now - HOUR_MS, mode),
      readiness: EXCHANGES.map((exchange): TraderReadiness => {
        const usdt = this.balances.get(exchange)?.list?.find((b) => b.asset === 'USDT');
        return { exchange, enabled: this.registry.isEnabled(exchange), connected: !!this.registry.get(exchange)?.isConfigured, usdtFree: usdt ? usdt.free : null };
      }),
      lastDecision: this.lastDecision,
    };
  }

  /** Newest first, from the database when it has them, else from memory. */
  async trades(limit: number, mode?: 'dry_run' | 'live'): Promise<TraderTrade[]> {
    const fromDb = await this.db.loadTrades(this.opts.now() - 90 * 24 * HOUR_MS, limit, mode);
    if (fromDb.length > 0) return fromDb;
    return this.history.filter((t) => !mode || t.mode === mode).slice(0, limit);
  }

  async summary(hours: number): Promise<TraderSummary> {
    const since = this.opts.now() - hours * HOUR_MS;
    const fromDb = await this.db.tradeSummary(since, hours);
    if (fromDb.rows.length > 0) return fromDb;
    // No database: summarise what is in memory.
    const rows = (['dry_run', 'live'] as const)
      .map((mode) => {
        const t = this.history.filter((x) => x.mode === mode && x.at >= since);
        const lat = t.filter((x) => x.latencyMs !== null).map((x) => x.latencyMs as number);
        return {
          mode,
          trades: t.length,
          wins: t.filter((x) => (x.realizedProfitUsd ?? 0) > 0).length,
          profitUsd: t.reduce((a, x) => a + (x.realizedProfitUsd ?? 0), 0),
          feesAssumedUsd: null,
          avgLatencyMs: lat.length ? lat.reduce((a, b) => a + b, 0) / lat.length : null,
        };
      })
      .filter((r) => r.trades > 0);
    return { windowHours: hours, rows, bySymbol: [] };
  }

  // --------------------------------------------------------------------- loop

  /** One pass over the scanner's best gaps. Passes never overlap. */
  tick(): Promise<void> {
    this.running ??= this.pass()
      .catch((err) => this.logger.warn(`Trader pass failed: ${messageOf(err)}`))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async pass(): Promise<void> {
    const settings = this.settings.get();
    const mode = settings.mode;
    if (mode === 'off' || !this.opts.allowed) return;
    const now = this.opts.now();
    const t = settings.trader;

    const scan = this.scanner.opportunities({ limit: 40, minNetBps: t.minNetBps, includeFlagged: false });
    // A gap that has closed is free to trade again when it reopens.
    const present = new Set(scan.items.map(keyOf));
    for (const [k, st] of this.routes) if (st.needsReset && !present.has(k)) st.needsReset = false;

    // The order limits live is held to. Unreadable limits stop the pass: nothing is traded (the guardrail fails closed too).
    const legLimitUsd = await this.legLimit(mode, now);
    if (legLimitUsd === undefined) return;

    for (const opp of scan.items.slice(0, CANDIDATES_PER_TICK)) {
      this.counters.considered++;
      const route = this.routes.get(keyOf(opp));
      const ctx: DecisionContext = {
        now,
        settings: t,
        feeBps: settings.scanner.feeBps,
        lastTradeAt: route?.lastTradeAt,
        gapNeedsReset: route?.needsReset ?? false,
        tradesLastHour: countSince(this.history, now - HOUR_MS, mode),
        realizedTodayUsd: sumProfit(this.history, utcDayStart(now), mode),
        funding: null,
        // Both modes: a route live could not trade (no key, orders off, nothing to fund it) is not simulated either.
        venuesReady: this.ready(opp.buyExchange) && this.ready(opp.sellExchange),
        legLimitUsd,
      };

      // The cheap rules first: they do not need the order books.
      const cheap = decide(opp, null, ctx);
      if (cheap.action === 'skip' && cheap.reason !== 'books_unavailable') {
        this.skip(opp, cheap.reason, now);
        continue;
      }
      const funding = await this.funding(opp.buyExchange, opp.sellExchange, opp.base, mode === 'dry_run');
      if (!funding) {
        this.skip(opp, 'not_fundable', now);
        continue;
      }
      ctx.funding = funding;
      const books = await this.books(opp);
      const d = decide(opp, books, ctx);
      if (d.action === 'skip') {
        this.skip(opp, d.reason, now);
        continue;
      }

      // Reading balances and books took time. If Stop was pressed or the mode changed meanwhile, this pass must not trade.
      if (this.settings.get().mode !== mode) return;

      this.lastDecision = { at: now, symbol: opp.symbol, action: 'trade', reason: `${d.expectedNetBps.toFixed(1)} bps after fees, ${d.expectedProfitUsd.toFixed(2)} USDT expected` };
      await this.execute(mode, opp, d, now);
      return; // one trade per pass
    }
  }

  private skip(opp: ScanOpportunity, reason: SkipReason, now: number): void {
    this.counters.skipped[reason] = (this.counters.skipped[reason] ?? 0) + 1;
    this.lastDecision = { at: now, symbol: opp.symbol, action: 'skip', reason };
  }

  /** `fresh` reads past the cache, and refuses a copy served because the exchange failed: an order would not have met that. */
  private async books(opp: ScanOpportunity, fresh = false): Promise<{ asks: [number, number][]; bids: [number, number][] } | null> {
    try {
      const [buy, sell] = await Promise.all([
        this.marketData.depth({ exchange: opp.buyExchange, symbol: opp.symbol, levels: BOOK_LEVELS, fresh }),
        this.marketData.depth({ exchange: opp.sellExchange, symbol: opp.symbol, levels: BOOK_LEVELS, fresh }),
      ]);
      if (fresh && (buy.stale || sell.stale)) return null;
      return { asks: buy.asks as [number, number][], bids: sell.bids as [number, number][] };
    } catch {
      return null;
    }
  }

  /**
   * The most one leg may be worth under the order limits: the per-order limit and half of what is left of today's
   * budget (a pair spends it twice). In a dry run the simulated trades since it was armed spend the budget too.
   * Undefined when the limits cannot be read.
   */
  private async legLimit(mode: Exclude<TraderMode, 'off'>, now: number): Promise<number | undefined> {
    try {
      const limits = await this.limits.get();
      const dayStart = dailyWindowStart(new Date(now));
      const real = await this.db.dailyNotionalSince(dayStart);
      const since = Math.max(dayStart.getTime(), this.armedSince ?? 0);
      const simulated =
        mode === 'dry_run' ? this.history.filter((x) => x.mode === 'dry_run' && x.at >= since).reduce((a, x) => a + 2 * x.notionalUsd, 0) : 0;
      this.limitsWarned = false;
      return Math.max(0, Math.min(limits.maxOrderUsd, (limits.maxDailyUsd - real - simulated) / 2));
    } catch (err) {
      if (!this.limitsWarned) this.logger.warn(`The order limits could not be read, so nothing is traded: ${messageOf(err)}`);
      this.limitsWarned = true;
      return undefined;
    }
  }

  /** The delay an order to this exchange would face, from the latency probe; null when it has not answered. */
  private rtt(exchange: ExchangeType): number | null {
    const m = this.latency?.getLatest().find((x) => x.exchange === exchange);
    return m && m.latencyMs >= 0 ? m.latencyMs : null;
  }

  // ---------------------------------------------------------------- execution

  private async execute(
    mode: Exclude<TraderMode, 'off'>,
    opp: ScanOpportunity,
    d: Extract<ReturnType<typeof decide>, { action: 'trade' }>,
    now: number,
  ): Promise<void> {
    const settings = this.settings.get();
    const fees = { buyBps: settings.scanner.feeBps[opp.buyExchange], sellBps: settings.scanner.feeBps[opp.sellExchange] };
    const base: Omit<TraderTrade, 'realizedProfitUsd' | 'status' | 'latencyMs' | 'buyOrderId' | 'sellOrderId' | 'note'> = {
      id: `tr-${this.startedAt.toString(36)}-${(++this.seq).toString(36)}`,
      mode,
      at: now,
      symbol: opp.symbol,
      buyExchange: opp.buyExchange,
      sellExchange: opp.sellExchange,
      qty: d.qty,
      notionalUsd: d.notionalUsd,
      expectedNetBps: d.expectedNetBps,
      expectedProfitUsd: d.expectedProfitUsd,
    };

    let trade: TraderTrade;
    if (mode === 'dry_run') {
      const settled = await this.settleSimulated(opp, d, fees, now);
      if (!settled) return; // the books could not be re-read, or Stop / a mode change came while it waited: nothing to record
      trade = { ...base, ...settled };
    } else {
      const started = Date.now();
      let result: PairResult | null = null;
      let failure: string | null = null;
      try {
        result = await this.execution.placePair(
          { symbol: opp.symbol, size: round8(d.qty), buyExchange: opp.buyExchange, sellExchange: opp.sellExchange, ifOneLegFails: 'auto_close' },
          { ip: null, source: 'trader' },
        );
      } catch (err) {
        failure = messageOf(err);
      }
      const latencyMs = Date.now() - started;
      this.balances.delete(opp.buyExchange);
      this.balances.delete(opp.sellExchange);
      trade = result
        ? {
            ...base,
            realizedProfitUsd: realizedProfit(result, fees).profitUsd,
            status: statusOf(result, d.notionalUsd, d.avgBuy),
            latencyMs,
            buyOrderId: result.legs.buy.orderId ?? null,
            sellOrderId: result.legs.sell.orderId ?? null,
            note: noteOf(result),
          }
        : { ...base, realizedProfitUsd: null, status: 'error', latencyMs, buyOrderId: null, sellOrderId: null, note: failure };
    }

    this.history.unshift(trade);
    if (this.history.length > KEEP_TRADES) this.history.length = KEEP_TRADES;
    this.counters.traded++;
    // The books were used (or the attempt failed): wait out the cooldown, and for a trade that went through, for the gap to reopen.
    this.routes.set(keyOf(opp), { lastTradeAt: now, needsReset: trade.status !== 'error' });
    void this.db.saveTrade(trade).catch((err: Error) => this.logger.warn(`Could not save a trade: ${err.message}`));
    await this.audit.record({
      ip: null,
      action: 'trader.trade',
      outcome: trade.status === 'error' || trade.status === 'exposed' ? 'error' : 'ok',
      detail: {
        mode, id: trade.id, symbol: trade.symbol, buy: trade.buyExchange, sell: trade.sellExchange, qty: trade.qty, status: trade.status,
        expectedProfitUsd: trade.expectedProfitUsd, realizedProfitUsd: trade.realizedProfitUsd, latencyMs: trade.latencyMs, note: trade.note,
      },
    });

    const reason = haltReason({
      status: trade.status,
      recent: this.history.filter((t) => t.mode === mode).map((t) => t.status),
      realizedTodayUsd: sumProfit(this.history, utcDayStart(now), mode),
      maxDailyLossUsd: settings.trader.maxDailyLossUsd,
      mode,
    });
    if (reason) await this.halt(reason);
  }

  /**
   * What a dry-run trade would have made if it had been sent: wait the order delay, re-read both books past the cache,
   * fill the two market orders on them, and apply the fills to the virtual accounts. Null (and nothing recorded) when
   * the books cannot be re-read, or the trader was stopped or changed mode meanwhile.
   */
  private async settleSimulated(
    opp: ScanOpportunity,
    d: Extract<ReturnType<typeof decide>, { action: 'trade' }>,
    fees: { buyBps: number; sellBps: number },
    now: number,
  ): Promise<Pick<TraderTrade, 'realizedProfitUsd' | 'status' | 'latencyMs' | 'buyOrderId' | 'sellOrderId' | 'note'> | null> {
    const delay = orderDelay(this.rtt(opp.buyExchange), this.rtt(opp.sellExchange));
    await this.opts.sleep(delay.ms);
    const books = await this.books(opp, true);
    if (this.settings.get().mode !== 'dry_run') return null;
    if (!books) {
      this.skip(opp, 'books_unavailable', now);
      return null;
    }
    const sim = simulatePair({ asks: books.asks, bids: books.bids, qty: d.qty, feeBuyBps: fees.buyBps, feeSellBps: fees.sellBps, notionalUsd: d.notionalUsd });
    // The simulated orders used up USDT and coins where the real ones would have, so a repeat finds less to trade with.
    this.ledger.adjust(opp.buyExchange, 'USDT', -sim.buyLeg.usdtSpent);
    this.ledger.adjust(opp.buyExchange, opp.base, sim.buyLeg.filledQty);
    this.ledger.adjust(opp.sellExchange, opp.base, -sim.sellLeg.filledQty);
    this.ledger.adjust(opp.sellExchange, 'USDT', sim.sellLeg.usdtReceived);
    return {
      realizedProfitUsd: sim.profitUsd,
      status: sim.status,
      latencyMs: delay.ms,
      buyOrderId: null,
      sellOrderId: null,
      note: describeSimulation(sim, { base: opp.base, delayMs: delay.ms, rttMs: delay.rttMs, measured: delay.measured, expectedNetBps: d.expectedNetBps }),
    };
  }

  // ----------------------------------------------------------------- balances

  private ready(e: ExchangeType): boolean {
    return this.registry.isEnabled(e) && !!this.registry.get(e)?.isConfigured;
  }

  private async balancesOf(e: ExchangeType, maxAgeMs: number): Promise<Balance[] | null> {
    const hit = this.balances.get(e);
    if (hit && this.opts.now() - hit.at <= maxAgeMs) return hit.list;
    const venue = this.registry.get(e);
    let list: Balance[] | null = null;
    if (venue?.getAccountBalance && this.ready(e)) {
      try {
        list = await venue.getAccountBalance();
      } catch {
        list = null;
      }
    }
    this.balances.set(e, { at: this.opts.now(), list });
    return list;
  }

  /** What the accounts can fund: the real balances, and for a dry run with the simulated fills applied on top. Null when a balance cannot be read. */
  private async funding(buy: ExchangeType, sell: ExchangeType, base: string, simulated: boolean): Promise<{ usdtFree: number; baseFree: number } | null> {
    const [b, s] = await Promise.all([this.balancesOf(buy, BALANCE_FRESH_MS), this.balancesOf(sell, BALANCE_FRESH_MS)]);
    if (!b || !s) return null;
    const usdtFree = b.find((x) => x.asset === 'USDT')?.free ?? 0;
    const baseFree = s.find((x) => x.asset === base)?.free ?? 0;
    return simulated ? { usdtFree: this.ledger.free(buy, 'USDT', usdtFree), baseFree: this.ledger.free(sell, base, baseFree) } : { usdtFree, baseFree };
  }

  private async refreshBalances(): Promise<void> {
    await Promise.all(EXCHANGES.filter((e) => this.ready(e)).map((e) => this.balancesOf(e, 0)));
  }

  /** Keeps the USDT figures on the page fresh without making the state request wait for the exchanges. */
  private async refreshBalancesIfStale(): Promise<void> {
    const stale = EXCHANGES.filter((e) => this.ready(e) && (!this.balances.has(e) || this.opts.now() - (this.balances.get(e)?.at ?? 0) > 30_000));
    await Promise.all(stale.map((e) => this.balancesOf(e, 0))).catch(() => undefined);
  }
}
