import { Injectable } from '@nestjs/common';
import type { ExchangeType, OrderSide, OrderType, Order, Fill } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';
import { RiskService } from '../risk/risk.service';

export interface TradeRequest {
  exchange: ExchangeType;
  side: OrderSide;
  type: OrderType;
  size: number;
  price?: number;
}

export interface TradeResult {
  orderId: string;
  exchange: ExchangeType;
  side: OrderSide;
  status: 'filled' | 'failed' | 'partial';
  filledSize: number;
  avgFillPrice: number;
  fee: number;
  netCost: number;
  timestamp: string;
  reason?: string;
}

/**
 * Places and manages trade orders across exchanges.
 */
@Injectable()
export class TradeExecutorService {
  constructor(
    private readonly execution: ExecutionService,
    private readonly risk: RiskService,
  ) {}

  async executeTrade(request: TradeRequest): Promise<TradeResult> {
    const riskResult = this.risk.checkOrder(request.exchange, request.side, request.size);
    if (!riskResult.passed) {
      return this.buildFailedResult(request, riskResult.violations.join('; '));
    }

    const result = await this.execution.placeOrder({
      exchange: request.exchange,
      side: request.side,
      type: request.type,
      size: request.size,
      price: request.price,
    });

    const filled = result.order;
    if (filled.status !== 'filled') {
      return this.toResult(filled, result.fill);
    }

    return this.toResult(filled, result.fill);
  }

  async executeArbTrade(
    buyExchange: ExchangeType,
    sellExchange: ExchangeType,
    pair: string,
    size: number,
  ): Promise<{ buy: TradeResult; sell: TradeResult; pnl: { gross: number; net: number } }> {
    const buyRequest: TradeRequest = { exchange: buyExchange, side: 'buy', type: 'market', size };
    const sellRequest: TradeRequest = { exchange: sellExchange, side: 'sell', type: 'market', size };

    const [buy, sell] = await Promise.all([
      this.executeTrade(buyRequest),
      this.executeTrade(sellRequest),
    ]);

    const gross = (sell.avgFillPrice * sell.filledSize) - (buy.avgFillPrice * buy.filledSize);
    const net = gross - buy.fee - sell.fee;

    return { buy, sell, pnl: { gross, net } };
  }

  getTradeHistory(): Promise<TradeResult[]> {
    const fills = this.execution.getAllFills();
    return Promise.resolve(
      fills.map((f: Fill) => ({
        orderId: f.orderId,
        exchange: f.exchange,
        side: f.side,
        status: 'filled' as const,
        filledSize: f.size,
        avgFillPrice: f.price,
        fee: f.fee,
        netCost: f.price * f.size + f.fee,
        timestamp: f.timestamp,
      })),
    );
  }

  private buildFailedResult(req: TradeRequest, reason: string): TradeResult {
    return {
      orderId: `failed_${Date.now()}`,
      exchange: req.exchange,
      side: req.side,
      status: 'failed',
      filledSize: 0,
      avgFillPrice: req.price ?? 0,
      fee: 0,
      netCost: 0,
      timestamp: new Date().toISOString(),
      reason,
    };
  }

  private toResult(order: Order, fill?: { fee: number }): TradeResult {
    const fee = fill?.fee ?? order.fills?.reduce((s, f) => s + f.fee, 0) ?? 0;
    const avg = order.avgFillPrice ?? 0;
    const isBuy = order.side === 'buy';
    return {
      orderId: order.id,
      exchange: order.exchange,
      side: order.side,
      status: order.status === 'filled' ? 'filled' : 'failed',
      filledSize: order.filledSize,
      avgFillPrice: avg,
      fee,
      netCost: avg * order.filledSize + (isBuy ? fee : -fee),
      timestamp: order.updatedAt,
    };
  }
}
