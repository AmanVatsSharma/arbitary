import { Injectable, Logger } from '@nestjs/common';
import {
  BinanceOrderBook,
  BinanceTicker,
  BinanceTrade,
} from '@arb-monitor/shared-types';

@Injectable()
export class BinanceService {
  private readonly logger = new Logger(BinanceService.name);
  private readonly baseUrl = 'https://api.binance.com';

  private async fetchJson<T>(path: string): Promise<T> {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 5_000);
    try {
      const res = await fetch(`${this.baseUrl}${path}`, {
        signal: controller.signal,
        headers: { Accept: 'application/json' },
      } as RequestInit);
      if (!res.ok) {
        throw new Error(`Binance API ${path} returned ${res.status}`);
      }
      return (await res.json()) as T;
    } finally {
      clearTimeout(timeout);
    }
  }

  async getTicker(symbol: string): Promise<BinanceTicker> {
    const data = await this.fetchJson<Record<string, string>>(
      `/api/v3/ticker/24hr?symbol=${symbol.toUpperCase()}`,
    );
    return {
      symbol: data.symbol,
      lastPrice: parseFloat(data.lastPrice),
      priceChangePercent: parseFloat(data.priceChangePercent),
      highPrice: parseFloat(data.highPrice),
      lowPrice: parseFloat(data.lowPrice),
      volume: parseFloat(data.volume),
      quoteVolume: parseFloat(data.quoteVolume),
      bidPrice: parseFloat(data.bidPrice),
      askPrice: parseFloat(data.askPrice),
    };
  }

  async getOrderBook(symbol: string, limit = 20): Promise<BinanceOrderBook> {
    const data = await this.fetchJson<{
      lastUpdateId: number;
      bids: [string, string][];
      asks: [string, string][];
    }>(`/api/v3/depth?symbol=${symbol.toUpperCase()}&limit=${limit}`);

    return {
      symbol: symbol.toUpperCase(),
      lastUpdateId: data.lastUpdateId,
      bids: data.bids.map(([price, quantity]) => ({
        price: parseFloat(price),
        quantity: parseFloat(quantity),
      })),
      asks: data.asks.map(([price, quantity]) => ({
        price: parseFloat(price),
        quantity: parseFloat(quantity),
      })),
    };
  }

  async getRecentTrades(symbol: string, limit = 50): Promise<BinanceTrade[]> {
    const data = await this.fetchJson<Array<{
      id: number;
      price: string;
      qty: string;
      quoteQty: string;
      time: number;
      isBuyerMaker: boolean;
    }>>(`/api/v3/trades?symbol=${symbol.toUpperCase()}&limit=${limit}`);

    return data.map((t) => ({
      id: t.id,
      price: parseFloat(t.price),
      qty: parseFloat(t.qty),
      quoteQty: parseFloat(t.quoteQty),
      time: t.time,
      isBuyerMaker: t.isBuyerMaker,
    }));
  }
}