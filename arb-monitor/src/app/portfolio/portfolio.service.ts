import { Injectable } from '@nestjs/common';
import type { Balance, ExchangeBalance, PortfolioSummary, Position } from '@arb-monitor/shared-types';

@Injectable()
export class PortfolioService {
  private readonly balances = new Map<string, ExchangeBalance>();
  private readonly positions = new Map<string, Position>();
  private sessionStartBalance: number = 100_000;
  private peakValue: number = 100_000;

  getBalances(exchange?: string): ExchangeBalance[] {
    const list = Array.from(this.balances.values());
    return exchange ? list.filter((b) => b.exchange === exchange) : list;
  }

  getPositions(exchange?: string): Position[] {
    const list = Array.from(this.positions.values());
    return exchange ? list.filter((p) => p.exchange === exchange) : list;
  }

  getPositionCount(): number {
    return this.positions.size;
  }

  getOpenPositionCount(): number {
    return this.getPositions().length;
  }

  async getDailyLossPct(): Promise<number> {
    const summary = this.getSummary();
    const loss = this.sessionStartBalance - summary.totalValue;
    return (loss / this.sessionStartBalance) * 100;
  }

  getSummary(): PortfolioSummary {
    const balances = this.getBalances();
    const totalValue = balances.reduce((s, b) => s + b.estimatedValue, 0);
    const positions = this.getPositions();
    const totalUnrealized = positions.reduce((s, p) => s + p.unrealizedPnl, 0);

    if (totalValue > this.peakValue) {
      this.peakValue = totalValue;
    }

    const totalRealized = positions.reduce((s, p) => s + p.realizedPnl, 0);

    return {
      totalValue,
      totalUnrealizedPnl: totalUnrealized,
      totalRealizedPnl: totalRealized,
      totalPnl: totalUnrealized + totalRealized,
      byExchange: balances,
      peakValue: this.peakValue,
      drawdownFromPeak: totalValue - this.peakValue,
      updatedAt: new Date().toISOString(),
    };
  }

  updateBalances(exchange: string, balances: Record<string, Balance>): void {
    const existing = this.balances.get(exchange);
    const estimatedValue = Object.values(balances).reduce(
      (s, b) => s + b.total * this.guessPrice(b.asset),
      0,
    );
    this.balances.set(exchange, {
      exchange: exchange as any,
      balances,
      estimatedValue,
      updatedAt: new Date().toISOString(),
    });
  }

  upsertPosition(position: Position): void {
    this.positions.set(position.id, position);
  }

  closePosition(id: string): Position | undefined {
    const pos = this.positions.get(id);
    if (pos) {
      this.positions.delete(id);
    }
    return pos;
  }

  private guessPrice(asset: string): number {
    const prices: Record<string, number> = { BTC: 105_000, ETH: 2_600, SOL: 200, USD: 1, USDT: 1 };
    return prices[asset] ?? 1;
  }
}
