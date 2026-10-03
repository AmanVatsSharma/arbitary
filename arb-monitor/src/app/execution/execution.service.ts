import { Injectable, OnModuleInit } from '@nestjs/common';
import type { Order, OrderSide, OrderType, ExecutionResult } from '@arb-monitor/shared-types';
import { ExecutionStrategy } from './execution.strategy';
import { WsEventsGateway } from './ws-events.gateway';
import { DatabaseService } from '../database/database.service';

@Injectable()
export class ExecutionService implements OnModuleInit {
  private readonly orders = new Map<string, Order>();
  private readonly fills: any[] = [];

  constructor(
    private readonly strategy: ExecutionStrategy,
    private readonly wsGateway: WsEventsGateway,
    private readonly db: DatabaseService,
  ) { }

  /** Restore persisted fills from PostgreSQL so history survives restarts. */
  async onModuleInit(): Promise<void> {
    if (!this.db.isReady) return;
    try {
      const persisted = (await this.db.loadFills(200)) as Array<Record<string, unknown>>;
      // loadFills returns newest-first; reverse so in-memory order is chronological
      for (const f of persisted.reverse()) {
        this.fills.push({
          id: String(f.id),
          orderId: String(f.orderId),
          exchange: String(f.exchange),
          symbol: f.symbol ? String(f.symbol) : undefined,
          side: String(f.side),
          price: Number(f.price),
          size: Number(f.size),
          fee: Number(f.fee ?? 0),
          feeAsset: f.feeAsset ? String(f.feeAsset) : undefined,
          timestamp: String(f.filledAt),
        });
      }
      if (persisted.length > 0) {
        // eslint-disable-next-line no-console
        console.log(`[ExecutionService] Restored ${persisted.length} fills from PostgreSQL`);
      }
    } catch {
      /* non-fatal */
    }
  }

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

      // Persist order state to PostgreSQL (non-blocking, failure-tolerant)
      void this.db.saveOrder({
        id: result.order.id,
        exchange: result.order.exchange,
        symbol: result.order.route,
        side: result.order.side,
        type: result.order.type,
        size: result.order.size,
        price: result.order.price,
        status: result.order.status,
        requestedSize: result.order.requestedSize,
        filledSize: result.order.filledSize,
        avgFillPrice: result.order.avgFillPrice,
      });

      if (result.fill) {
        this.fills.push(result.fill);
        this.wsGateway.broadcastFill(result.fill);

        // Persist the fill
        void this.db.saveFill({
          id: result.fill.id ?? `fill_${result.order.id}`,
          orderId: result.order.id,
          exchange: result.fill.exchange ?? result.order.exchange,
          symbol: result.order.route,
          side: result.fill.side ?? result.order.side,
          price: result.fill.price,
          size: result.fill.size,
          fee: result.fill.fee,
          feeAsset: result.fill.feeAsset,
        });
      }
      return result;
    } catch (error) {
      order.status = 'failed';
      order.updatedAt = new Date().toISOString();
      this.wsGateway.broadcastOrder(order);

      // Persist the failed attempt too (audit trail)
      void this.db.saveOrder({
        id: order.id,
        exchange: order.exchange,
        symbol: order.route,
        side: order.side,
        type: order.type,
        size: order.size,
        price: order.price,
        status: 'failed',
        requestedSize: order.requestedSize,
        filledSize: order.filledSize,
      });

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

  /** Live Binance account balances (wallet view). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    const s = this.strategy as unknown as {
      getAccountBalance?: () => Promise<Array<{ asset: string; free: number; locked: number }>>;
    };
    return s.getAccountBalance ? s.getAccountBalance() : [];
  }

  /** Live Binance trade history for the default symbol. */
  async getRecentTrades(limit = 20): Promise<unknown[]> {
    const s = this.strategy as unknown as {
      getRecentTrades?: (limit?: number) => Promise<unknown[]>;
    };
    return s.getRecentTrades ? s.getRecentTrades(limit) : [];
  }

  getAllFills(): any[] {
    return [...this.fills].reverse();
  }

  isLiveConfigured(): boolean {
    return (this.strategy as { isConfigured?: boolean }).isConfigured ?? false;
  }
}
