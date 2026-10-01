import { Injectable } from '@nestjs/common';
import {
  ArbOpportunity,
  ExchangeQuote,
  ExchangeType,
} from '@arb-monitor/shared-types';
import { appConfig } from '../config';

/**
 * Pure cross-exchange arbitrage math over the latest two-sided quotes.
 *
 * For every directed pair (buy A @ ask, sell B @ bid):
 *   grossDiff = bid_B - ask_A
 *   netDiff   = bid_B * (1 - feeB) - ask_A * (1 + feeA)   [taker both legs]
 *
 * Quotes older than `quoteStaleAfterMs` (or with invalid sides) are excluded
 * so opportunities are never computed from stale prices.
 */
@Injectable()
export class ArbitrageService {
  compute(quotes: Map<ExchangeType, ExchangeQuote>): ArbOpportunity[] {
    const now = Date.now();
    const fresh = [...quotes.values()].filter(
      (q) =>
        now - q.receivedAt <= appConfig.quoteStaleAfterMs &&
        Number.isFinite(q.bid) &&
        Number.isFinite(q.ask) &&
        q.bid > 0 &&
        q.ask > 0,
    );

    const opportunities: ArbOpportunity[] = [];
    for (const buy of fresh) {
      for (const sell of fresh) {
        if (buy.exchange === sell.exchange) continue;
        opportunities.push(this.evaluate(buy, sell, now));
      }
    }
    // Best net first.
    opportunities.sort((a, b) => b.netPct - a.netPct);
    return opportunities;
  }

  private evaluate(
    buy: ExchangeQuote,
    sell: ExchangeQuote,
    now: number,
  ): ArbOpportunity {
    const feeBuy = appConfig.takerFeeBps[buy.exchange] / 10_000;
    const feeSell = appConfig.takerFeeBps[sell.exchange] / 10_000;

    const grossDiff = sell.bid - buy.ask;
    const netDiff = sell.bid * (1 - feeSell) - buy.ask * (1 + feeBuy);

    return {
      buyExchange: buy.exchange,
      sellExchange: sell.exchange,
      buyPrice: buy.ask,
      sellPrice: sell.bid,
      grossDiff,
      grossPct: (grossDiff / buy.ask) * 100,
      netDiff,
      netPct: (netDiff / buy.ask) * 100,
      worstLegAgeMs: Math.round(
        now - Math.min(buy.receivedAt, sell.receivedAt),
      ),
    };
  }
}
