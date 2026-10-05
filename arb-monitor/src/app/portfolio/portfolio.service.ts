import { Injectable } from '@nestjs/common';
import type { Balance, ExchangeBalance, ExchangeType, PortfolioSummary, Position } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';
import { PriceService, PriceSnapshot } from './price.service';

/** Portfolio computed from the live account of every connected exchange and real prices. No constants, no guesses. */
@Injectable()
export class PortfolioService {
  private readonly positions = new Map<string, Position>();
  private readonly latest = new Map<ExchangeType, ExchangeBalance>();
  private sessionStartValue: number | null = null;
  private peakValue = 0;

  constructor(
    private readonly execution: ExecutionService,
    private readonly prices: PriceService,
  ) {}

  /**
   * Re-reads balances from every connected exchange and values them. An exchange that fails to answer is left out
   * of this round (the others still show); with nothing connected the portfolio is empty.
   */
  async refresh(): Promise<void> {
    const exchanges = this.execution.connectedExchanges();
    for (const known of Array.from(this.latest.keys())) if (!exchanges.includes(known)) this.latest.delete(known);
    if (exchanges.length === 0) return;

    let snapshot: PriceSnapshot;
    try {
      snapshot = await this.prices.snapshot();
    } catch {
      snapshot = { usdPrice: (asset) => (asset === 'USDT' ? 1 : null) };
    }

    for (const exchange of exchanges) {
      let raw: Array<{ asset: string; free: number; locked: number }>;
      try {
        raw = await this.execution.getAccountBalance(exchange);
      } catch {
        this.latest.delete(exchange);
        continue;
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
      this.latest.set(exchange, {
        exchange,
        balances,
        estimatedValue: total,
        updatedAt: new Date().toISOString(),
        unvaluedAssets,
      });
    }

    const all = Array.from(this.latest.values()).reduce((sum, e) => sum + e.estimatedValue, 0);
    if (this.sessionStartValue === null && this.latest.size > 0) this.sessionStartValue = all;
    this.peakValue = Math.max(this.peakValue, all);
  }

  getBalances(): ExchangeBalance[] {
    return Array.from(this.latest.values());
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
