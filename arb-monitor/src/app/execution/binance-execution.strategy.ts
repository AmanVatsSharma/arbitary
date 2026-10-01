import { Injectable, Logger } from '@nestjs/common';
import type { ExecutionResult, ExecutionStrategy, Order, OrderSide, ExchangeType } from '@arb-monitor/shared-types';
import { WsEventsGateway } from './ws-events.gateway';

/**
 * Live order execution via Binance Spot REST API (HMAC-SHA256 signed).
 *
 * Configure with real credentials at runtime:
 *   POST /api/execution/config  { "apiKey": "...", "apiSecret": "..." }
 *
 * Or set env vars before startup:
 *   BINANCE_API_KEY, BINANCE_API_SECRET, BINANCE_BASE_URL
 *
 * Testnet: set BINANCE_BASE_URL=https://testnet.binance.vision
 *   (testnet keys must come from https://testnet.binance.vision)
 */
@Injectable()
export class BinanceExecutionStrategy implements ExecutionStrategy {
  private readonly logger = new Logger(BinanceExecutionStrategy.name);
  private readonly baseUrl: string;
  private apiKey = '';
  private apiSecret = '';
  private configured = false;

  constructor(private readonly ws: WsEventsGateway) {
    const raw = process.env.BINANCE_BASE_URL?.trim();
    this.baseUrl = raw && raw.length > 0 ? raw.replace(/\/+$/, '') : 'https://api.binance.com';
  }

  /** Call this once at startup or via the config endpoint to supply credentials. */
  configure(key: string, secret: string): void {
    this.apiKey = key.trim();
    this.apiSecret = secret.trim();
    this.configured = !!(this.apiKey && this.apiSecret);
    this.logger.log(
      this.configured
        ? `Binance live strategy configured (baseUrl=${this.baseUrl})`
        : 'Binance strategy: missing key or secret — will fail on execute',
    );
  }

  get isConfigured(): boolean {
    return this.configured;
  }

  // ------------------------------------------------------------------ //
  // ExecutionStrategy interface                                         //
  // ------------------------------------------------------------------ //

  async execute(order: Order): Promise<ExecutionResult> {
    this.ensureConfigured();

    const binanceSymbol = this.normaliseSymbol(order.exchange, order.route);
    const side = order.side === 'buy' ? 'BUY' : 'SELL';
    const type = order.type === 'market' ? 'MARKET' : 'LIMIT';
    const qty = this.roundQty(order.size);

    const params: Record<string, string> = {
      symbol: binanceSymbol,
      side,
      type,
      quantity: qty,
      timestamp: Date.now().toString(),
      recvWindow: '5000',
    };

    if (type === 'LIMIT' && order.price) {
      params.price = this.roundPrice(order.price).toString();
      params.timeInForce = 'GTC';
    }

    this.logger.log(`Placing ${type} ${side} ${qty} ${binanceSymbol} on Binance`);

    const data = (await this.signedRequest('POST', '/api/v3/order', params)) as Record<string, unknown>;

    const binanceStatus = typeof data.status === 'string' ? data.status : 'FILLED';
    const filledQty = typeof data.executedQty === 'string' ? parseFloat(data.executedQty) : 0;
    const avgFillPrice = typeof data.price === 'string' ? parseFloat(data.price) : undefined;
    const orderId = typeof data.orderId === 'number' ? String(data.orderId) : typeof data.orderId === 'string' ? data.orderId : order.id;

    const updated: Order = {
      ...order,
      status: this.mapStatus(binanceStatus),
      filledSize: filledQty,
      avgFillPrice,
      updatedAt: new Date().toISOString(),
    };

    const fill = filledQty > 0
      ? {
          id: typeof data.clientOrderId === 'string' ? data.clientOrderId : `fill_${Date.now()}`,
          orderId,
          exchange: 'binance' as ExchangeType,
          side: order.side,
          price: avgFillPrice ?? 0,
          size: filledQty,
          fee: 0,
          feeAsset: (order.side === 'buy' ? 'QUOTE' : 'BASE') as 'QUOTE' | 'BASE',
          timestamp: new Date().toISOString(),
        }
      : undefined;

    if (fill) {
      updated.fills = [fill];
      // Fetch trade list to get actual fees
      try {
        const rawTrades = await this.signedRequest('GET', '/api/v3/myTrades', {
          symbol: binanceSymbol,
          orderId: typeof data.orderId === 'number' ? String(data.orderId) : String(data.orderId ?? ''),
        }) as unknown;
        const trades = Array.isArray(rawTrades) ? (rawTrades as Record<string, unknown>[]) : [];
        if (trades.length) {
          const totalFee = trades.reduce((s: number, t) => s + parseFloat(typeof t.commission === 'string' ? t.commission : '0'), 0);
          const feeAsset = typeof trades[0].commissionAsset === 'string' ? trades[0].commissionAsset : (order.side === 'buy' ? 'QUOTE' : 'BASE');
          updated.fills = [{
            ...fill,
            fee: totalFee,
            feeAsset: feeAsset as 'QUOTE' | 'BASE',
          }];
        }
      } catch {
        // Non-fatal: fee stays at 0
      }
    }

    this.logger.log(`Order ${orderId} → ${updated.status} (filled ${filledQty})`);

    // Broadcast via WebSocket
    this.ws.broadcastOrder(updated);

    return { order: updated, fill: updated.fills[0] };
  }

  async cancel(orderId: string): Promise<Order | null> {
    this.ensureConfigured();
    const symbol = this.defaultSymbol;
    try {
      const data = (await this.signedRequest('DELETE', '/api/v3/order', {
        symbol,
        orderId,
      })) as Record<string, unknown>;
      const status = typeof data.status === 'string' ? data.status : 'CANCELED';
      this.logger.log(`Cancelled order ${orderId} on ${symbol}: ${status}`);
      const cancelled: Order = {
        id: orderId,
        exchange: 'binance',
        side: 'buy',
        type: 'limit',
        size: 0,
        status: 'cancelled',
        requestedSize: 0,
        filledSize: 0,
        fills: [],
        createdAt: new Date().toISOString(),
        updatedAt: new Date().toISOString(),
        route: symbol,
      };
      this.ws.broadcastOrder(cancelled);
      return cancelled;
    } catch (err) {
      this.logger.warn(`Cancel failed for ${orderId}: ${(err as Error).message}`);
      return null;
    }
  }

  async getOrder(orderId: string): Promise<Order | null> {
    this.ensureConfigured();
    try {
      const data = (await this.signedRequest('GET', '/api/v3/order', {
        symbol: this.defaultSymbol,
        orderId,
      })) as Record<string, unknown>;
      return this.binanceOrderToDomain(data);
    } catch {
      return null;
    }
  }

  async getOpenOrders(_exchange?: string): Promise<Order[]> {
    this.ensureConfigured();
    const symbol = this.defaultSymbol;
    try {
      const data = (await this.signedRequest('GET', '/api/v3/openOrders', {
        symbol,
      })) as unknown as Record<string, unknown>[];
      return (Array.isArray(data) ? data : []).map((o) => this.binanceOrderToDomain(o));
    } catch (err) {
      this.logger.warn(`getOpenOrders failed: ${(err as Error).message}`);
      return [];
    }
  }

  // ------------------------------------------------------------------ //
  // Helpers                                                             //
  // ------------------------------------------------------------------ //

  private get defaultSymbol(): string {
    return (process.env.BINANCE_SYMBOL ?? 'BTCUSDT').trim();
  }

  private ensureConfigured(): void {
    if (!this.configured) {
      throw new Error(
        'BinanceExecutionStrategy not configured — call configure(apiKey, apiSecret) or POST /api/execution/config first.',
      );
    }
  }

  private normaliseSymbol(_exchange: string, route?: string): string {
    if (route && /^[A-Z]{2,}/.test(route.replace(/[^A-Z]/g, ''))) {
      return route.replace(/[^A-Z]/g, '').slice(0, 20);
    }
    return this.defaultSymbol;
  }

  /** Binance spot requires 8 decimal places max, trailing zeros stripped. */
  private roundQty(qty: number): string {
    const v = Math.max(0, qty);
    return v.toFixed(8).replace(/\.?0+$/, '') || '0';
  }

  private roundPrice(price: number): number {
    return Math.round(price * 100) / 100;
  }

  private mapStatus(binanceStatus: string): Order['status'] {
    switch (binanceStatus) {
      case 'NEW':
      case 'PARTIALLY_FILLED':
        return 'submitted';
      case 'FILLED':
        return 'filled';
      case 'CANCELED':
      case 'EXPIRED':
        return 'cancelled';
      case 'REJECTED':
      case 'EXPIRED_IN_MATCH':
        return 'failed';
      default:
        return 'submitted';
    }
  }

  private binanceOrderToDomain(o: Record<string, unknown>): Order {
    const status = typeof o.status === 'string' ? o.status : 'NEW';
    const executedQty = typeof o.executedQty === 'string' ? parseFloat(o.executedQty) : 0;
    const priceStr = typeof o.price === 'string' ? o.price : undefined;
    const avg = executedQty > 0 && priceStr ? parseFloat(priceStr) : undefined;
    const transactTime = typeof o.transactTime === 'number' ? o.transactTime : Date.now();
    const updateTime = typeof o.updateTime === 'number' ? o.updateTime : transactTime;
    return {
      id: typeof o.orderId === 'number' ? String(o.orderId) : typeof o.orderId === 'string' ? o.orderId : crypto.randomUUID(),
      exchange: 'binance',
      side: typeof o.side === 'string' ? o.side.toLowerCase() as Order['side'] : 'buy',
      type: typeof o.type === 'string' ? o.type.toLowerCase() as Order['type'] : 'limit',
      size: typeof o.origQty === 'string' ? parseFloat(o.origQty) : 0,
      price: avg,
      status: this.mapStatus(status),
      requestedSize: typeof o.origQty === 'string' ? parseFloat(o.origQty) : 0,
      filledSize: executedQty,
      avgFillPrice: avg,
      createdAt: new Date(transactTime).toISOString(),
      updatedAt: new Date(updateTime).toISOString(),
      fills: [],
      route: typeof o.symbol === 'string' ? o.symbol : '',
    };
  }

  // ------------------------------------------------------------------ //
  // Low-level signed HTTP                                              //
  // ------------------------------------------------------------------ //

  private async signedRequest(
    method: 'GET' | 'POST' | 'DELETE',
    path: string,
    params: Record<string, string>,
  ): Promise<Record<string, unknown>> {
    const url = new URL(this.baseUrl + path);
    const query = new URLSearchParams(params).toString();

    const signature = this.hmac(query);
    const target = `${path}?${query}&signature=${signature}`;

    const res = await fetch(this.baseUrl + target, {
      method,
      headers: this.headers(),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      throw new Error(`Binance ${method} ${path} → HTTP ${res.status}: ${body.slice(0, 300)}`);
    }

    return res.json() as Promise<Record<string, unknown>>;
  }

  private headers(): Record<string, string> {
    return {
      'X-MBX-APIKEY': this.apiKey,
      Accept: 'application/json',
      'Content-Type': 'application/x-www-form-urlencoded',
    };
  }

  private hmac(queryString: string): string {
    const { createHmac } = require('node:crypto');
    return createHmac('sha256', this.apiSecret).update(queryString).digest('hex');
  }
}
