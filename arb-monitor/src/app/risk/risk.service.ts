import { Injectable } from '@nestjs/common';
import type { Order, OrderSide, OrderStatus, RiskCheckResult, ExchangeType, Fill } from '@arb-monitor/shared-types';
import { WsEventsGateway } from '../execution/ws-events.gateway';

/**
 * Enforces basic pre-trade risk constraints.
 * Extend with exchange-specific margin, max position, and circuit-breaker rules.
 */
@Injectable()
export class RiskService {
  private maxOrderSize = 10; // base units
  private minBalanceRequired = 100; // quote units

  constructor(private readonly wsGateway: WsEventsGateway) {}

  checkOrder(
    exchange: ExchangeType,
    side: OrderSide,
    size: number,
    balance?: number,
  ): RiskCheckResult {
    const violations: string[] = [];

    if (size <= 0 || isNaN(size)) {
      violations.push('Order size must be a positive number');
    }

    if (size > this.maxOrderSize) {
      violations.push(`Order size ${size} exceeds max allowed ${this.maxOrderSize}`);
    }

    if (side === 'buy' && typeof balance === 'number' && balance < this.minBalanceRequired) {
      violations.push(
        `Insufficient balance: ${balance} < ${this.minBalanceRequired} required`,
      );
    }

    const passed = violations.length === 0;
    if (!passed) {
      this.wsGateway.broadcastOrder({
        id: `risk_${Date.now()}`,
        exchange,
        side,
        type: 'limit',
        size,
        price: 0,
        status: 'failed' as OrderStatus,
        reason: violations.join('; '),
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        requestedSize: size,
        filledSize: 0,
        fills: [] as Fill[],
      });
    }

    return { passed, violations };
  }

  getMaxOrderSize() {
    return this.maxOrderSize;
  }

  setMaxOrderSize(value: number) {
    this.maxOrderSize = value;
  }

  getMinBalanceRequired() {
    return this.minBalanceRequired;
  }
}
