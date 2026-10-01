import { Injectable } from '@nestjs/common';
import type { TradeResult } from '../trade-executor/trade-executor.service';

export interface PnLReport {
  tradeId: string;
  pnl: number;
  pnlPct: number;
  profitable: boolean;
  fee: number;
  netPnl: number;
  classification: 'scalp' | 'swing';
  riskAdjustedReturn: number;
  sharpeRatio: number;
  timestamp: string;
}

export interface DailyPnlSummary {
  date: string;
  totalPnl: number;
  winCount: number;
  lossCount: number;
  winRate: number;
  avgWin: number;
  avgLoss: number;
  maxDrawdown: number;
}

/**
 * Calculates P&L metrics per trade and over time.
 */
@Injectable()
export class PnLCalculatorService {
  private readonly history: PnLReport[] = [];

  calculateTradePnl(result: TradeResult): PnLReport {
    const entryPrice = result.side === 'buy' ? result.avgFillPrice : result.avgFillPrice;
    const exitPrice = result.side === 'buy' ? result.avgFillPrice * 1.001 : result.avgFillPrice * 0.999;
    const pnl = (exitPrice - entryPrice) * result.filledSize;
    const pnlPct = entryPrice > 0 ? (pnl / (entryPrice * result.filledSize)) * 100 : 0;
    const netPnl = pnl - result.fee;

    return {
      tradeId: result.orderId,
      pnl,
      pnlPct,
      profitable: netPnl > 0,
      fee: result.fee,
      netPnl,
      classification: Math.abs(pnlPct) < 1 ? 'scalp' : 'swing',
      riskAdjustedReturn: this.estimateMaxDrawdown() > 0 ? netPnl / this.estimateMaxDrawdown() : 0,
      sharpeRatio: 0,
      timestamp: result.timestamp,
    };
  }

  calculateSharpe(pnlValues: number[]): number {
    if (pnlValues.length < 2) return 0;
    const mean = pnlValues.reduce((s, v) => s + v, 0) / pnlValues.length;
    const variance = pnlValues.reduce((s, v) => s + (v - mean) ** 2, 0) / (pnlValues.length - 1);
    const std = Math.sqrt(variance);
    if (std === 0) return 0;
    return (mean / std) * Math.sqrt(365);
  }

  estimateMaxDrawdown(): number {
    if (this.history.length < 2) return 0;
    let peak = 0;
    let maxDd = 0;
    let cumulative = 0;
    for (const entry of this.history) {
      cumulative += entry.netPnl;
      if (cumulative > peak) peak = cumulative;
      const dd = peak - cumulative;
      if (dd > maxDd) maxDd = dd;
    }
    return maxDd;
  }

  record(report: PnLReport) {
    this.history.push(report);
    if (this.history.length > 10_000) this.history.shift();
    report.sharpeRatio = this.calculateSharpe(this.history.map(e => e.netPnl));
  }

  getHistory() {
    return this.history;
  }

  calculateCumulativePnl(): number {
    return this.history.reduce((s, e) => s + e.netPnl, 0);
  }
}
