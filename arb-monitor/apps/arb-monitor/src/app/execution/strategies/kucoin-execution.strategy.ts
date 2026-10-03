import { Injectable, Logger } from '@nestjs/common';
import type { Order, ExecutionResult, ExecutionStrategy } from '@arb/shared-types';

@Injectable()
export class KuCoinExecutionStrategy implements ExecutionStrategy {
  private readonly logger = new Logger(KuCoinExecutionStrategy.name);

  async execute(order: Order): Promise<ExecutionResult> {
    this.logger.debug(`execute ${order.id} kucoin side=${order.side} size=${order.size}`);
    const latencyMs = 70 + Math.random() * 200;
    await new Promise((r) => setTimeout(r, latencyMs));
    const fillPrice = (order.price ?? 60_000) * (1 + (Math.random() - 0.5) * 0.0007);
    const fill = {
      id: `fill-${order.id}-${Date.now()}`,
      orderId: order.id,
      exchange: 'kucoin',
      side: order.side,
      price: Number(fillPrice.toFixed(2)),
      size: order.size,
      fee: Number((order.size * fillPrice * 0.001).toFixed(4)),
      feeAsset: 'USDT',
      timestamp: new Date().toISOString(),
    };
    return { order: { ...order, status: 'filled', avgFillPrice: fill.price, filledSize: order.size, fills: [fill], updatedAt: fill.timestamp }, fill };
  }

  async cancel(orderId: string): Promise<Order | null> {
    this.logger.debug(`cancel ${orderId}`);
    return { id: orderId, exchange: 'kucoin', side: 'buy', type: 'market', size: 0, status: 'cancelled', requestedSize: 0, filledSize: 0, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), fills: [], reason: 'user cancelled' } as any;
  }

  async getOrder(orderId: string): Promise<Order | null> {
    return null;
  }

  async getOpenOrders(exchange?: string): Promise<Order[]> {
    return [];
  }
}
