import { Injectable } from '@nestjs/common';

export interface AutoTradeOpportunity {
  symbol: string;
  buyExchange: string;
  sellExchange: string;
  buyPrice: number;
  sellPrice: number;
  spreadBps: number;
  timestamp: string;
  recommendedSize: number;
  estimatedProfit: number;
}

export interface AutoTradeConfig {
  enabled: boolean;
  minSpreadBps: number;
  maxPositionSize: number;
  maxDailyTrades: number;
  exchanges: string[];
}

/**
 * Informational spread evaluator only. It never places orders: real cross-exchange
 * arbitrage is impossible while Binance is the only execution venue.
 */
@Injectable()
export class AutoTradeService {
  private readonly config: AutoTradeConfig = {
    enabled: false,
    minSpreadBps: 25,
    maxPositionSize: 5,
    maxDailyTrades: 50,
    exchanges: ['binance', 'okx', 'kucoin', 'mexc', 'bitget'],
  };

  getConfig(): AutoTradeConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<AutoTradeConfig>): AutoTradeConfig {
    this.config.enabled = patch.enabled ?? this.config.enabled;
    if (patch.minSpreadBps) this.config.minSpreadBps = patch.minSpreadBps;
    if (patch.maxPositionSize) this.config.maxPositionSize = patch.maxPositionSize;
    if (patch.maxDailyTrades) this.config.maxDailyTrades = patch.maxDailyTrades;
    if (patch.exchanges) this.config.exchanges = patch.exchanges;
    return this.getConfig();
  }

  evaluate(observations: Array<{ exchange: string; price: number; symbol: string }>): AutoTradeOpportunity[] {
    const bySymbol = new Map<string, typeof observations>();
    for (const obs of observations) {
      if (!this.config.exchanges.includes(obs.exchange)) continue;
      const key = obs.symbol;
      if (!bySymbol.has(key)) bySymbol.set(key, []);
      bySymbol.get(key)!.push(obs);
    }

    const opportunities: AutoTradeOpportunity[] = [];
    for (const [symbol, rows] of bySymbol.entries()) {
      rows.sort((a, b) => a.price - b.price);
      const bestBid = rows[rows.length - 1]!;
      const bestAsk = rows[0]!;
      if (bestBid.exchange === bestAsk.exchange) continue;

      const spread = bestBid.price - bestAsk.price;
      const spreadBps = (spread / bestAsk.price) * 10_000;

      if (spreadBps >= this.config.minSpreadBps) {
        opportunities.push({
          symbol,
          buyExchange: bestAsk.exchange,
          sellExchange: bestBid.exchange,
          buyPrice: bestAsk.price,
          sellPrice: bestBid.price,
          spreadBps: Math.round(spreadBps * 100) / 100,
          timestamp: new Date().toISOString(),
          recommendedSize: Math.min(this.config.maxPositionSize, Math.floor(spread * 100) / 100),
          estimatedProfit: Math.round(spread * this.config.maxPositionSize * 100) / 100,
        });
      }
    }
    return opportunities;
  }
}
