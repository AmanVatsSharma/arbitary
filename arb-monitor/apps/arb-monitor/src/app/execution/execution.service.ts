import { Injectable } from '@nestjs/common';
import type { ExecutionResult, Order } from '@arb/shared-types';
import { EventEmitter2 } from '@nestjs/event-emitter';

@Injectable()
export class ExecutionService {
  constructor(private readonly eventEmitter: EventEmitter2) {}

  async execute(order: Order): Promise<ExecutionResult> {
    await this.simulateLatency(80, 250);
    const fill = {
      id: `fill-${Date.now()}`,
      orderId: order.id,
      exchange: order.exchange,
      side: order.side,
      price: order.price ?? 60_000 + (Math.random() - 0.5) * 100,
      size: order.size,
      fee: order.size * 0.001,
      feeAsset: order.exchange === 'binance' ? 'BNB' : 'USDT',
      timestamp: new Date().toISOString(),
    };
    const updated: Order = {
      ...order,
      status: 'filled',
      filledSize: order.size,
      avgFillPrice: fill.price,
      fills: [fill],
      updatedAt: fill.timestamp,
    };
    this.eventEmitter.emit('order.filled', updated);
    return { order: updated, fill };
  }

  async cancel(orderId: string): Promise<Order | null> {
    await this.simulateLatency(30, 100);
    this.eventEmitter.emit('order.cancelled', { orderId });
    return { id: orderId, status: 'cancelled' } as Order;
  }

  async getOrder(orderId: string): Promise<Order | null> {
    return { id: orderId, status: 'filled' } as Order;
  }

  async getOpenOrders(exchange?: string): Promise<Order[]> {
    return [];
  }
}

function simulateLatency(min: number, max: number): Promise<void> {
  const ms = min + Math.random() * (max - min);
  return new Promise((r) => setTimeout(r, ms));
}
