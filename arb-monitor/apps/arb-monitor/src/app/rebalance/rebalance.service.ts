import { Injectable, Logger } from '@nestjs/common';
import type { Rebalance, RebalanceRequest, RebalanceStatus } from '@arb/shared-types';

export interface RebalanceResult {
  id: string;
  status: RebalanceStatus;
  startedAt: string;
  completedAt?: string;
  ordersPlaced: number;
  ordersFailed: number;
  errors: string[];
}

@Injectable()
export class RebalanceService {
  private readonly logger = new Logger(RebalanceService.name);
  private rebalances = new Map<string, RebalanceResult>();

  async rebalance(request: RebalanceRequest): Promise<RebalanceResult> {
    const id = `rebalance-${Date.now()}`;
    const result: RebalanceResult = { id, status: 'in_progress', startedAt: new Date().toISOString(), ordersPlaced: 0, ordersFailed: 0, errors: [] };
    this.rebalances.set(id, result);
    this.logger.debug(`start rebalance ${id} portfolio=${request.portfolioId}`);
    await new Promise((r) => setTimeout(r, 10));
    result.status = 'completed';
    result.completedAt = new Date().toISOString();
    return result;
  }

  async get(id: string): Promise<RebalanceResult | null> {
    return this.rebalances.get(id) ?? null;
  }

  async cancel(id: string): Promise<boolean> {
    const r = this.rebalances.get(id);
    if (!r) return false;
    r.status = 'cancelled';
    r.completedAt = new Date().toISOString();
    return true;
  }

  async list(portfolioId?: string): Promise<RebalanceResult[]> {
    return Array.from(this.rebalances.values());
  }
}
