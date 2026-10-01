import { Injectable, Logger } from '@nestjs/common';
import type { PortfolioSnapshot, PortfolioPosition, RiskMetrics } from '@arb/shared-types';

export interface PortfolioState {
  balances: Record<string, { free: number; locked: number }>;
  positions: PortfolioPosition[];
  totalValueUsd: number;
  lastUpdated: string;
}

@Injectable()
export class PortfolioService {
  private readonly logger = new Logger(PortfolioService.name);
  private state: PortfolioState = {
    balances: { USDT: { free: 50_000, locked: 0 }, BTC: { free: 0.15, locked: 0 }, ETH: { free: 1.2, locked: 0 } },
    positions: [],
    totalValueUsd: 0,
    lastUpdated: new Date().toISOString(),
  };

  getSnapshot(): PortfolioSnapshot {
    const btcPrice = 60_000;
    const ethPrice = 3_000;
    const btcValue = this.state.balances.BTC.free * btcPrice;
    const ethValue = this.state.balances.ETH.free * ethPrice;
    const usdtValue = this.state.balances.USDT.free;
    this.state.totalValueUsd = btcValue + ethValue + usdtValue;
    return {
      totalValueUsd: Number(this.state.totalValueUsd.toFixed(2)),
      availableUsd: Number(usdtValue.toFixed(2)),
      positions: this.state.positions.map((p) => ({ ...p, pnlUsd: Number(p.pnlUsd.toFixed(4)), pnlPct: Number(p.pnlPct.toFixed(4)) })),
      lastUpdated: this.state.lastUpdated,
    };
  }

  updateBalance(asset: string, free: number, locked: number): void {
    this.state.balances[asset] = { free, locked };
    this.state.lastUpdated = new Date().toISOString();
  }

  addPosition(position: PortfolioPosition): void {
    this.state.positions.push(position);
  }

  getRiskMetrics(): RiskMetrics {
    const exposure = this.state.positions.reduce((sum, p) => sum + Math.abs(p.notionalUsd), 0);
    const total = this.state.totalValueUsd || 50_000;
    return {
      exposureRatio: Number((exposure / total).toFixed(4)),
      leverage: 1.0,
      marginUsed: 0,
      freeMargin: this.state.balances.USDT.free,
      positionsAtRisk: this.state.positions.filter((p) => Math.abs(p.pnlPct) > 5).length,
      maxDrawdown: 0,
    };
  }
}
