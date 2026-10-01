import { Injectable } from '@nestjs/common';
import type { TradeReport, RouteReport, ExchangeReport, Order } from '@arb/shared-types';
import { RiskService } from '../risk/risk.service';

@Injectable()
export class ReportsService {
  private readonly orders: Order[] = [];
  private sessionStart = Date.now();

  constructor(private readonly riskService: RiskService) {}

  getTradeReport(): TradeReport {
    const wins = this.orders.filter((o) => o.status === 'filled' && (o.avgFillPrice ?? 0) > 0).length;
    const losses = this.orders.filter((o) => o.status === 'failed' || o.status === 'cancelled').length;
    const total = wins + losses;
    const winRate = total > 0 ? wins / total : 0;
    const totalPnl = this.orders.reduce((s, o) => s + (o.fills.reduce((f, fi) => f + (o.side === 'sell' ? fi.price * fi.size - fi.fee : -(fi.price * fi.size + fi.fee)), 0)), 0);
    const grossProfit = Math.max(0, totalPnl);
    const grossLoss = Math.min(0, totalPnl);
    return {
      totalTrades: total,
      winningTrades: wins,
      losingTrades: losses,
      winRate: round2(winRate),
      totalPnl: round2(totalPnl),
      avgWin: wins > 0 ? round2(grossProfit / wins) : 0,
      avgLoss: losses > 0 ? round2(grossLoss / losses) : 0,
      profitFactor: grossLoss !== 0 ? round2(Math.abs(grossProfit / grossLoss)) : grossProfit > 0 ? Infinity : 0,
      bestTrade: 0,
      worstTrade: 0,
      byRoute: [],
      byExchange: [],
      tradePnlValues: [],
    };
  }

  getSessionStats() {
    const now = Date.now();
    const uptimeSec = Math.floor((now - this.sessionStart) / 1000);
    return {
      startedAt: new Date(this.sessionStart).toISOString(),
      ordersPlaced: this.orders.length,
      ordersFilled: this.orders.filter((o) => o.status === 'filled').length,
      ordersCancelled: this.orders.filter((o) => o.status === 'cancelled').length,
      ordersFailed: this.orders.filter((o) => o.status === 'failed').length,
      openPositions: 0,
      pnl: 0,
      dailyPnl: 0,
      startingBalance: 50_000,
    };
  }
}

function round2(n: number): number { return Math.round(n * 100) / 100; }
