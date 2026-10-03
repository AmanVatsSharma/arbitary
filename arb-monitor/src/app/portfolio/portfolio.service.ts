import { Injectable } from '@nestjs/common';
import type { Balance, ExchangeBalance, PortfolioSummary, Position } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';
import { PriceService, PriceSnapshot } from './price.service';

/** Portfolio computed from the live Binance account and real prices. No constants, no guesses. */
@Injectable()
export class PortfolioService {
  private readonly positions = new Map<string, Position>();
  private latest: ExchangeBalance | null = null;
  private sessionStartValue: number | null = null;
  private peakValue = 0;

  constructor(
    private readonly execution: ExecutionService,
    private readonly prices: PriceService,
  ) {}

  /** Re-reads balances from Binance and values them. Leaves the portfolio empty when not connected. */
  async refresh(): Promise<void> {
    if (!this.execution.isLiveConfigured()) {
      this.latest = null;
      return;
    }
    const raw = await this.execution.getAccountBalance();
    let snapshot: PriceSnapshot;
    try {
      snapshot = await this.prices.snapshot();
    } catch {
      snapshot = { usdPrice: (asset) => (asset === 'USDT' ? 1 : null) };
    }

    const balances: Record<string, Balance> = {};
    const unvaluedAssets: string[] = [];
    let total = 0;
    for (const b of raw) {
      const amount = b.free + b.locked;
      const usd = snapshot.usdPrice(b.asset);
      const valueUsd = usd === null ? null : amount * usd;
      balances[b.asset] = { asset: b.asset, free: b.free, locked: b.locked, total: amount, valueUsd };
      if (valueUsd === null) unvaluedAssets.push(b.asset);
      else total += valueUsd;
    }
    this.latest = {
      exchange: 'binance',
      balances,
      estimatedValue: total,
      updatedAt: new Date().toISOString(),
      unvaluedAssets,
    };
    if (this.sessionStartValue === null) this.sessionStartValue = total;
    this.peakValue = Math.max(this.peakValue, total);
  }

  getBalances(): ExchangeBalance[] {
    return this.latest ? [this.latest] : [];
  }

  getPositions(exchange?: string): Position[] {
    const list = Array.from(this.positions.values());
    return exchange ? list.filter((p) => p.exchange === exchange) : list;
  }

  async getSummary(): Promise<PortfolioSummary> {
    await this.refresh();
    const balances = this.getBalances();
    const totalValue = balances.reduce((s, b) => s + b.estimatedValue, 0);
    const positions = this.getPositions();
    const totalUnrealized = positions.reduce((s, p) => s + p.unrealizedPnl, 0);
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
}
