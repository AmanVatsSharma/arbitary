import { Injectable } from '@nestjs/common';
import type { Order, Fill, ExchangeType } from '@arb-monitor/shared-types';

/**
 * Strategy interface for order execution.
 * Implementation: BinanceExecutionStrategy (live exchange only).
 */
export abstract class ExecutionStrategy {
  abstract readonly isConfigured: boolean;
  abstract execute(order: Order): Promise<{ order: Order; fill?: Fill }>;
  abstract cancel(orderId: string): Promise<Order | null>;
  abstract getOrder(orderId: string): Promise<Order | null>;
  abstract getOpenOrders(exchange?: ExchangeType): Promise<Order[]>;
}
