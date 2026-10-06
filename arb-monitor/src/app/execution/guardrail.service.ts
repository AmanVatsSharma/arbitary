import { Injectable } from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { DatabaseService } from '../database/database.service';
import { MarketStreamService } from '../market/market-stream.service';
import { MicrostructureService } from '../microstructure/microstructure.service';
import { LimitsService } from '../settings/limits.service';
import { dailyWindowStart } from './daily-window';
import { evaluateOrder, GuardInput, GuardResult } from './guardrail';

@Injectable()
export class GuardrailService {
  constructor(
    private readonly limits: LimitsService,
    private readonly db: DatabaseService,
    private readonly market: MarketStreamService,
    private readonly micro?: MicrostructureService,
  ) {}

  /** Throws DatabaseUnavailableError when limits or the ledger cannot be read (fail closed). */
  async check(input: GuardInput): Promise<GuardResult> {
    const limits = await this.limits.get();
    const spentTodayUsd = (await this.db.dailyNotionalSince(dailyWindowStart(new Date()))) + (input.pendingUsd ?? 0);
    return evaluateOrder(input, { limits, referencePrice: this.referencePrice(input), spentTodayUsd });
  }

  /** The live price an order on this exchange would cross (ask for a buy, bid for a sell), or null. Used by the pair edge check. */
  referencePriceFor(exchange: ExchangeType, symbol: string, side: 'buy' | 'sell'): number | null {
    return this.referencePrice({ exchange, symbol, side, type: 'market', size: 1 });
  }

  /** Best ask (buy) / bid (sell) from the exchange's live feed, or null if missing, stale or for another symbol. */
  private referencePrice(input: GuardInput): number | null {
    const exchange = input.exchange ?? 'binance';
    return exchange === 'binance' ? this.binancePrice(input) : this.otherVenuePrice(exchange, input);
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
}
