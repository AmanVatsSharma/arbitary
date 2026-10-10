import { Injectable, Optional } from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { DatabaseService } from '../database/database.service';
import { InstrumentsService } from '../instruments/instruments.service';
import { MarketStreamService } from '../market/market-stream.service';
import { MicrostructureService } from '../microstructure/microstructure.service';
import { LimitsService } from '../settings/limits.service';
import { dailyWindowStart } from './daily-window';
import { evaluateOrder, GuardInput, GuardResult, Liquidity } from './guardrail';

/** Where a reference price came from: the live feeds (BTC only) or the bulk snapshot (any listed symbol). */
type PriceSource = 'live' | 'instruments';

@Injectable()
export class GuardrailService {
  constructor(
    private readonly limits: LimitsService,
    private readonly db: DatabaseService,
    private readonly market: MarketStreamService,
    private readonly micro?: MicrostructureService,
    @Optional() private readonly instruments?: InstrumentsService,
  ) {}

  /** Throws DatabaseUnavailableError when limits or the ledger cannot be read (fail closed). */
  async check(input: GuardInput): Promise<GuardResult> {
    const limits = await this.limits.get();
    const spentTodayUsd = (await this.db.dailyNotionalSince(dailyWindowStart(new Date()))) + (input.pendingUsd ?? 0);
    const exchange = input.exchange ?? 'binance';
    const { price, source } = this.resolve(input);

    // The exchange's symbol list only matters for a symbol the owner has not named, when any-symbol is on.
    let listed: boolean | undefined;
    if (!limits.symbols.includes(input.symbol) && limits.allowAnySymbol && this.instruments?.catalogReady(exchange)) {
      listed = this.instruments.listed(exchange, input.symbol);
    }

    // Thin-market data only for a price that came from the snapshot; the live feed's own symbol is unchanged.
    let liquidity: Liquidity | undefined;
    if (source === 'instruments') {
      liquidity = this.instruments?.liquidity(exchange, input.symbol) ?? { spreadBps: null, volume24hUsd: null };
    }

    return evaluateOrder(input, { limits, referencePrice: price, spentTodayUsd, listed, liquidity });
  }

  /** The live price an order on this exchange would cross (ask for a buy, bid for a sell), or null. Used by the pair edge check. */
  referencePriceFor(exchange: ExchangeType, symbol: string, side: 'buy' | 'sell'): number | null {
    return this.resolve({ exchange, symbol, side, type: 'market', size: 1 }).price;
  }

  /** The live feeds first (so BTC behaves exactly as before), then the bulk snapshot for any other listed symbol. */
  private resolve(input: GuardInput): { price: number | null; source: PriceSource | null } {
    const exchange = input.exchange ?? 'binance';
    const live = exchange === 'binance' ? this.binancePrice(input) : this.otherVenuePrice(exchange, input);
    if (live !== null) return { price: live, source: 'live' };
    const snap = this.snapshotPrice(exchange, input);
    return snap === null ? { price: null, source: null } : { price: snap, source: 'instruments' };
  }

  private binancePrice(input: GuardInput): number | null {
    const t = this.market.getTickerSnapshot();
    if (!t || t.symbol !== input.symbol) return null;
    const fresh = t.receivedAt !== undefined && Date.now() - t.receivedAt <= appConfig.feedStaleAfterMs;
    if (!fresh) return null;
    const price = input.side === 'buy' ? t.askPrice : t.bidPrice;
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  /** OKX, KuCoin, MEXC: the latest quote of that venue's recorded live feed, only for the instrument the feeds track. */
  private otherVenuePrice(exchange: ExchangeType, input: GuardInput): number | null {
    if (!this.micro || input.symbol !== this.micro.symbol) return null;
    const q = this.micro.referenceQuote(exchange, appConfig.feedStaleAfterMs);
    if (!q) return null;
    const price = input.side === 'buy' ? q.ask : q.bid;
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  /** Best ask (buy) / bid (sell) from the exchange's bulk ticker, only while it is no older than the 10 s rule. */
  private snapshotPrice(exchange: ExchangeType, input: GuardInput): number | null {
    const q = this.instruments?.referenceQuote(exchange, input.symbol, appConfig.feedStaleAfterMs);
    if (!q) return null;
    const price = input.side === 'buy' ? q.ask : q.bid;
    return Number.isFinite(price) && price > 0 ? price : null;
  }
}
