import { Injectable, Logger } from '@nestjs/common';
import type { Position, RiskLimit, RiskMetrics, TradeRequest } from '@arb/shared-types';

export interface RiskCheckResult {
  approved: boolean;
  reason?: string;
  adjustedSize?: number;
}

@Injectable()
export class RiskService {
  private readonly logger = new Logger(RiskService.name);
  private readonly limits: RiskLimit[] = [
    { id: 'pos-btc', asset: 'BTC', maxPositionUsd: 100_000, maxLeverage: 5, currentExposureUsd: 0, updatedAt: new Date().toISOString() },
    { id: 'pos-eth', asset: 'ETH', maxPositionUsd: 50_000, maxLeverage: 3, currentExposureUsd: 0, updatedAt: new Date().toISOString() },
  ];

  validateTradeRequest(request: TradeRequest): RiskCheckResult {
    const notional = request.size * (request.price ?? 60_000);
    const limit = this.limits.find((l) => l.asset === request.asset);
    if (limit && limit.currentExposureUsd + notional > limit.maxPositionUsd) {
      return { approved: false, reason: `exceeds ${request.asset} position limit ${limit.maxPositionUsd}` };
    }
    return { approved: true };
  }

  scoreOpportunity(spreadPct: number, netAfterFeesPct: number, estimatedSlippagePct: number): number {
    return Number(Math.max(0, netAfterFeesPct - estimatedSlippagePct * 2).toFixed(4));
  }

  getMetrics(): RiskMetrics {
    return {
      exposureRatio: 0.3,
      leverage: 1.0,
      marginUsed: 0,
      freeMargin: 50_000,
      positionsAtRisk: 0,
      maxDrawdown: 0,
    };
  }

  updateLimits(limits: Partial<RiskLimit>[]): void {
    for (const patch of limits) {
      const idx = this.limits.findIndex((l) => l.id === patch.id);
      if (idx !== -1) this.limits[idx] = { ...this.limits[idx], ...patch, updatedAt: new Date().toISOString() };
    }
  }
}
