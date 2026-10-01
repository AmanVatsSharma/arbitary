import { Injectable } from '@nestjs/common';
import type { Order, OrderSide, OrderType, ExecutionResult } from '@arb-monitor/shared-types';
import { ExecutionStrategy } from './execution.strategy';
import { WsEventsGateway } from './ws-events.gateway';

@Injectable()
export class ExecutionService {
  private readonly orders = new Map<string, Order>();
  private readonly fills: any[] = [];

  constructor(
    private readonly strategy: ExecutionStrategy,
    private readonly wsGateway: WsEventsGateway,
  ) {}

  async placeOrder(params: {
    exchange: string;
    side: OrderSide;
    size: number;
    price?: number;
    type?: OrderType;
  }): Promise<ExecutionResult> {
    const order: Order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      exchange: params.exchange as Order['exchange'],
      side: params.side,
      type: params.type ?? 'limit',
      size: params.size,
      price: params.price,
      status: 'pending',
      requestedSize: params.size,
      filledSize: 0,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      fills: [],
    };

    this.orders.set(order.id, order);

    try {
      const result = await this.strategy.execute(order);
      this.wsGateway.broadcastOrder(result.order);
      if (result.fill) {
        this.fills.push(result.fill);
        this.wsGateway.broadcastFill(result.fill);
      }
      return result;
    } catch (error) {
      order.status = 'failed';
      order.updatedAt = new Date().toISOString();
      this.wsGateway.broadcastOrder(order);
      throw error;
    }
  }

  async cancelOrder(orderId: string): Promise<Order | null> {
    const result = await this.strategy.cancel(orderId);
    if (result) this.wsGateway.broadcastOrder(result);
    return result;
  }

  getOrder(id: string): Order | undefined {
    return this.orders.get(id);
  }

  async getOpenOrders(exchange?: string | import('@arb-monitor/shared-types').ExchangeType): Promise<Order[]> {
    return this.strategy.getOpenOrders(exchange as any);
  }

  getAllFills(): any[] {
    return [...this.fills].reverse();
  }

  isLiveConfigured(): boolean {
    return (this.strategy as { isConfigured?: boolean }).isConfigured ?? false;
  }
}
