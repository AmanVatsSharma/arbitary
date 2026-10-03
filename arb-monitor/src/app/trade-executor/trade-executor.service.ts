import { Injectable } from '@nestjs/common';
import type { ExchangeType, OrderSide, Fill } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';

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

/** Read-only view of executed trades. Orders are only ever placed via ExecutionService.placeOrder. */
@Injectable()
export class TradeExecutorService {
  constructor(private readonly execution: ExecutionService) {}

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
}
