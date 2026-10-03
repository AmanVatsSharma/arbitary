import { Injectable } from '@nestjs/common';
import type { ExchangeType, SessionStats, ExchangeReport, RouteReport } from '@arb-monitor/shared-types';
import { PnLCalculatorService, DailyPnlSummary } from '../pnl-calculator/pnl-calculator.service';
import { TradeExecutorService } from '../trade-executor/trade-executor.service';
import { ArbitrageEngine } from '../arbitrage/arbitrage.engine';

export interface TradeReport {
  totalTrades: number;
  winningTrades: number;
  losingTrades: number;
  winRate: number;
  totalPnl: number;
  avgWin: number;
  avgLoss: number;
  profitFactor: number;
  bestTrade: number;
  worstTrade: number;
  byRoute: RouteReport[];
  byExchange: ExchangeReport[];
  tradePnlValues: number[];
}

export interface SpreadReport {
  timestamp: string;
  spreads: { pair: string; buyExchange: string; sellExchange: string; spread: number; spreadPct: number }[];
  avgSpread: number;
  maxSpread: number;
  minSpread: number;
  opportunitiesFound: number;
}

export interface DailyReport {
  date: string;
  totalPnl: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  maxDrawdown: number;
}

@Injectable()
export class ReportingService {
  constructor(
    private readonly pnl: PnLCalculatorService,
    private readonly tradeExecutor: TradeExecutorService,
    private readonly arbEngine: ArbitrageEngine,
  ) {}

  async generateTradeReport(): Promise<TradeReport> {
    const trades = await this.tradeExecutor.getTradeHistory();
    const enriched = trades.map(t => ({
      orderId: t.orderId,
      exchange: t.exchange,
      side: t.side,
      route: t.side === 'sell' ? `${t.exchange}:sell` : `${t.exchange}:buy`,
      fillPrice: t.avgFillPrice,
      size: t.filledSize,
      fee: t.fee,
      pnl: t.side === 'sell' ? t.netCost : -t.netCost,
      pnlPct: 0,
      timestamp: t.timestamp,
    }));

    const wins = enriched.filter(t => t.pnl > 0);
    const losses = enriched.filter(t => t.pnl <= 0);
    const totalPnl = enriched.reduce((s, t) => s + t.pnl, 0);
    const winValues = wins.map(w => w.pnl);
    const lossValues = losses.map(l => l.pnl);

    return {
      totalTrades: enriched.length,
      winningTrades: wins.length,
      losingTrades: losses.length,
      winRate: enriched.length > 0 ? (wins.length / enriched.length) * 100 : 0,
      totalPnl,
      avgWin: winValues.length > 0 ? winValues.reduce((s, v) => s + v, 0) / winValues.length : 0,
      avgLoss: lossValues.length > 0 ? lossValues.reduce((s, v) => s + v, 0) / lossValues.length : 0,
      profitFactor: lossValues.length > 0 ? Math.abs(winValues.reduce((s, v) => s + v, 0) / lossValues.reduce((s, v) => s + v, 0)) : 0,
      bestTrade: winValues.length > 0 ? Math.max(...winValues) : 0,
      worstTrade: lossValues.length > 0 ? Math.min(...lossValues) : 0,
      byRoute: this.buildRouteReports(enriched),
      byExchange: this.buildExchangeReports(enriched),
      tradePnlValues: enriched.map(e => e.pnl),
    };
  }

  getSessionStats(): SessionStats {
    const history = this.pnl.getHistory();
    const totalPnl = history.reduce((s, e) => s + e.netPnl, 0);
    const wins = history.filter(e => e.profitable).length;

    return {
      startedAt: history.length > 0 ? history[0].timestamp : new Date().toISOString(),
      ordersPlaced: history.length,
      ordersFilled: history.filter(e => e.profitable).length,
      ordersCancelled: 0,
      ordersFailed: 0,
      openPositions: 0,
      pnl: totalPnl,
      dailyPnl: totalPnl,
      startingBalance: 100_000,
    };
  }

  generateSpreadReport(
    spreads: { pair?: string; buyExchange: string; sellExchange: string; spread: number; spreadPct: number; timestamp: string }[] = [],
  ): SpreadReport {
    const items = (spreads.length > 0 ? spreads : this.arbEngine.getRecentSpreads().map(s => ({
      buyExchange: s.buyExchange,
      sellExchange: s.sellExchange,
      spread: s.spread,
      spreadPct: s.spreadPct,
      timestamp: s.timestamp,
    }))).map(s => ({
      pair: 'BTC/USDT',
      buyExchange: s.buyExchange,
      sellExchange: s.sellExchange,
      spread: s.spread,
      spreadPct: s.spreadPct,
    }));

    const vals = items.map(i => i.spread);
    const pcts = items.map(i => i.spreadPct);

    return {
      timestamp: new Date().toISOString(),
      spreads: items,
      avgSpread: avg(vals),
      maxSpread: Math.max(...vals, 0),
      minSpread: Math.min(...vals, 0),
      opportunitiesFound: pcts.filter(p => p > 0.15).length,
    };
  }

  async getDashboardSummary() {
    const [tradeReport, cumulativePnl] = await Promise.all([
      this.generateTradeReport(),
      Promise.resolve(this.pnl.calculateCumulativePnl()),
    ]);

    const pnlHistory = this.pnl.getHistory();
    const today = new Date().toISOString().slice(0, 10);
    const todayPnls = pnlHistory.filter(e => e.timestamp.startsWith(today)).map(e => e.netPnl);

    return {
      totalTrades: tradeReport.totalTrades,
      cumulativePnl,
      winRate: tradeReport.winRate,
      sharpeRatio: this.pnl.calculateSharpe(todayPnls),
      todayPnl: todayPnls.reduce((s, v) => s + v, 0),
      maxDrawdown: this.pnl.estimateMaxDrawdown(),
    };
  }

  getExportData() {
    return {
      trades: this.pnl.getHistory(),
      summary: this.getSessionStats(),
      generatedAt: new Date().toISOString(),
    };
  }

  private buildRouteReports(
    trades: { route?: string; pnl: number }[],
  ): RouteReport[] {
    const byRoute = new Map<string, { pnl: number; count: number; wins: number; losses: number }>();
    for (const t of trades) {
      const route = t.route ?? 'unknown';
      if (!byRoute.has(route)) byRoute.set(route, { pnl: 0, count: 0, wins: 0, losses: 0 });
      const entry = byRoute.get(route)!;
      entry.pnl += t.pnl;
      entry.count++;
      if (t.pnl > 0) entry.wins++; else entry.losses++;
    }
    return Array.from(byRoute.entries()).map(([route, data]) => ({
      route,
      trades: data.count,
      wins: data.wins,
      losses: data.losses,
      totalPnl: data.pnl,
      avgNetPct: data.count > 0 ? data.pnl / data.count : 0,
      maxNetPct: data.count > 0 ? Math.abs(data.pnl / data.count) : 0,
    }));
  }

  private buildExchangeReports(
    trades: { exchange: string; pnl: number }[],
  ): ExchangeReport[] {
    const byExchange = new Map<string, { pnl: number; count: number }>();
    for (const t of trades) {
      if (!byExchange.has(t.exchange)) byExchange.set(t.exchange, { pnl: 0, count: 0 });
      const entry = byExchange.get(t.exchange)!;
      entry.pnl += t.pnl;
      entry.count++;
    }
    return Array.from(byExchange.entries()).map(([exchange, data]) => ({
      exchange: exchange as ExchangeType,
      trades: data.count,
      totalPnl: data.pnl,
      avgSlippage: 0,
    }));
  }
}

function avg(arr: number[]): number {
  return arr.length > 0 ? arr.reduce((s, v) => s + v, 0) / arr.length : 0;
}
