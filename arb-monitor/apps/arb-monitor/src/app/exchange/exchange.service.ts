import { Injectable, Logger } from '@nestjs/common';
import type { ExchangeBalance, OrderBook, Trade, OrderBookDelta, TradeResult, TradeRequest } from '@arb/shared-types';

export interface ExchangeInfo {
  id: string;
  name: string;
  apiKey?: string;
  secret?: string;
  passphrase?: string;
  enabled: boolean;
  env: 'prod' | 'sandbox';
}

export interface NormalizedOrderBook {
  symbol: string;
  bids: { price: number; qty: number }[];
  asks: { price: number; qty: number }[];
  ts: number;
}

@Injectable()
export class ExchangeService {
  private readonly logger = new Logger(ExchangeService.name);
  private exchanges = new Map<string, ExchangeInfo>();

  register(info: ExchangeInfo) {
    this.exchanges.set(info.id, info);
  }

  async getBalances(exchangeId: string): Promise<ExchangeBalance[]> {
    return [{ asset: 'USDT', free: 50000, locked: 0, total: 50000, usdValue: 50000 }];
  }

  async getOrderBook(exchangeId: string, symbol: string): Promise<NormalizedOrderBook> {
    return {
      symbol,
      bids: [{ price: 60_000, qty: 0.5 }],
      asks: [{ price: 60_050, qty: 0.5 }],
      ts: Date.now(),
    };
  }

  async placeOrder(exchangeId: string, req: TradeRequest): Promise<TradeResult> {
    this.logger.debug(`place order on ${exchangeId} ${req.side} ${req.asset}`);
    return {
      exchangeId,
      exchangeOrderId: `local-${Date.now()}`,
      status: 'filled',
      filledQty: req.size,
      avgFillPrice: req.price ?? 60_000,
      fee: 0,
    };
  }

  async fetchRecentTrades(exchangeId: string, symbol: string): Promise<Trade[]> {
    const now = Date.now();
    return Array.from({ length: 10 }).map((_, i) => ({
      id: `t-${i}`,
      ts: now - i * 1000,
      side: i % 2 === 0 ? 'buy' : 'sell',
      price: 60_000 + (Math.random() - 0.5) * 20,
      qty: 0.1 + Math.random() * 0.5,
      value: 0,
    }));
  }

  list() {
    return Array.from(this.exchanges.values());
  }
}
