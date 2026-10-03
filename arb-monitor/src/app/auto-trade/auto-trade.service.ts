import { Injectable } from '@nestjs/common';
import type { OrderSide, OrderType, Order } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';
import { RiskService } from '../risk/risk.service';
import { PnLCalculatorService } from '../pnl-calculator/pnl-calculator.service';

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

@Injectable()
export class AutoTradeService {
  private readonly config: AutoTradeConfig = {
    enabled: false,
    minSpreadBps: 25,
    maxPositionSize: 5,
    maxDailyTrades: 50,
    exchanges: ['binance', 'okx', 'kucoin', 'mexc'],
  };

  private tradeCountToday = 0;
  private lastTradeDate = '';
  private pendingTrades: Array<Promise<void>> = [];

  constructor(
    private readonly execution: ExecutionService,
    private readonly risk: RiskService,
    private readonly pnl: PnLCalculatorService,
  ) {}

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
    const today = new Date().toISOString().slice(0, 10);
    if (today !== this.lastTradeDate) {
      this.tradeCountToday = 0;
      this.lastTradeDate = today;
    }

    const bySymbol = new Map<string, typeof observations>();
    for (const obs of observations) {
      if (!this.config.exchanges.includes(obs.exchange)) continue;
      const key = obs.symbol;
      if (!bySymbol.has(key)) bySymbol.set(key, []);
      bySymbol.get(key)!.push(obs);
    }

    const opportunities: AutoTradeOpportunity[] = [];
    const todayRemaining = this.config.maxDailyTrades - this.tradeCountToday;
    const maxAllowed = Math.min(10, todayRemaining);

    for (const [symbol, rows] of bySymbol.entries()) {
      if (maxAllowed <= 0) break;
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

  async executeArbTrade(symbol: string, buyExchange: string, sellExchange: string, size: number) {
    if (!this.config.enabled) return { status: 'disabled' };
    if (this.tradeCountToday >= this.config.maxDailyTrades) return { status: 'daily_limit' };

    const riskCheck = this.risk.checkOrder(buyExchange as any, 'buy', size);
    if (!riskCheck.passed) return { status: 'risk_rejected', violations: riskCheck.violations };

    const buyPromise = this.execution.placeOrder({
      exchange: buyExchange,
      side: 'buy',
      type: 'market',
      size,
    }).then(result => ({ side: 'buy' as OrderSide, order: result.order, fill: result.fill }));

    const sellPromise = this.execution.placeOrder({
      exchange: sellExchange,
      side: 'sell',
      type: 'market',
      size,
    }).then(result => ({ side: 'sell' as OrderSide, order: result.order, fill: result.fill }));

    try {
      const [buyResult, sellResult] = await Promise.all([buyPromise, sellPromise]);
      this.tradeCountToday++;

      const buyPrice = buyResult.order.avgFillPrice ?? 0;
      const sellPrice = sellResult.order.avgFillPrice ?? 0;
      const fee = (buyResult.fill?.fee ?? 0) + (sellResult.fill?.fee ?? 0);
      const net = (sellPrice - buyPrice) * size - fee;

      const report = this.pnl.calculateTradePnl({
        orderId: `arb_${Date.now()}`,
        exchange: buyExchange as any,
        side: 'buy',
        status: 'filled',
        filledSize: size,
        avgFillPrice: buyPrice,
        fee,
        netCost: buyPrice * size + fee,
        timestamp: new Date().toISOString(),
      });
      this.pnl.record(report);

      return { status: 'filled', buy: buyResult.order, sell: sellResult.order, netPnl: net };
    } catch (err) {
      return { status: 'error', message: String(err) };
    }
  }

  recordTrade(): void {
    this.tradeCountToday++;
  }
}
