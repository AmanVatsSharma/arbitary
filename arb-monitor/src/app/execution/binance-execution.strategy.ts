import { Injectable, Logger } from '@nestjs/common';
import type { ExecutionResult, ExecutionStrategy, Order, OrderSide, ExchangeType } from '@arb-monitor/shared-types';
import { getPublicJson } from '../common/public-json';
import { BINANCE_BASE_URL } from './binance-constants';
import { applyBinanceRules, parseBinanceRules, type BinanceRules } from './binance-rules';
import { buildSignedQuery } from './binance-signing';
import { isPlainSymbol, symbolsToQuery } from './venues/symbol-list';
import { classifyVenueError, OrderNotSentError, type ExchangeVenue, type OutcomeClass, type VenueCredentials } from './venues/venue';
import { WsEventsGateway } from './ws-events.gateway';

/**
 * Live order execution via Binance Spot REST API (HMAC-SHA256 signed), mainnet only.
 *
 * Credentials are stored encrypted in Postgres and loaded by CredentialsService
 * (Settings → Binance connection); there is no environment variable, testnet, or
 * base-URL override. Every order must carry an explicit, validated symbol.
 */
@Injectable()
export class BinanceExecutionStrategy implements ExecutionStrategy, ExchangeVenue {
  private readonly logger = new Logger(BinanceExecutionStrategy.name);
  readonly id: ExchangeType = 'binance';
  readonly label = 'Binance';
  private readonly baseUrl = BINANCE_BASE_URL;
  private apiKey = '';
  private apiSecret = '';
  private configured = false;
  /** Circuit breaker: after an auth rejection (HTTP 401/-2015), pause signed
   *  requests for 60s so we don't hammer the exchange with bad credentials. */
  private authBlockedUntil = 0;

  constructor(private readonly ws: WsEventsGateway) {}

  /** Supply credentials (loaded from the encrypted store at boot, or just connected in Settings). */
  configure(key: string, secret: string): void {
    this.apiKey = key.trim();
    this.apiSecret = secret.trim();
    this.configured = !!(this.apiKey && this.apiSecret);
    this.authBlockedUntil = 0; // fresh credentials lift the circuit breaker
    this.logger.log(
      this.configured
        ? `Binance live strategy configured (baseUrl=${this.baseUrl})`
        : 'Binance strategy: missing key or secret — will fail on execute',
    );
  }

  /** Forget the credentials (Settings → Disconnect). */
  disconnect(): void {
    this.apiKey = '';
    this.apiSecret = '';
    this.configured = false;
    this.authBlockedUntil = 0;
    this.logger.log('Binance credentials cleared');
  }

  get isConfigured(): boolean {
    return this.configured;
  }

  configureCredentials(c: VenueCredentials): void {
    this.configure(c.apiKey, c.apiSecret);
  }

  clearCredentials(): void {
    this.disconnect();
  }

  classifyError(err: unknown): OutcomeClass {
    return classifyVenueError(err);
  }

  // ------------------------------------------------------------------ //
  // ExecutionStrategy interface                                         //
  // ------------------------------------------------------------------ //

  async execute(order: Order): Promise<ExecutionResult> {
    this.ensureConfigured();

    // Reject malformed orders before they reach the exchange. Each is a refusal before anything was sent, so it is
    // definitive and never counts toward the daily limit.
    if (!Number.isFinite(order.size) || order.size <= 0) {
      throw new OrderNotSentError(
        `Invalid order size "${order.size}" — refusing to send to Binance. Check the quantity field in the order form.`,
      );
    }
    if (order.type !== 'market' && (!Number.isFinite(order.price) || (order.price ?? 0) <= 0)) {
      throw new OrderNotSentError(
        `Invalid limit price "${order.price}" — refusing to send to Binance. Limit orders require a positive price.`,
      );
    }

    const binanceSymbol = this.requireSymbol(order);
    const side = order.side === 'buy' ? 'BUY' : 'SELL';
    const type = order.type === 'market' ? 'MARKET' : 'LIMIT';
    // Fit the order to this symbol's own tick, step and minimums. A symbol whose rules cannot be read is not traded.
    const fitted = applyBinanceRules(await this.rulesLoader(binanceSymbol), { type: order.type === 'market' ? 'market' : 'limit', size: order.size, price: order.price });
    const qty = fitted.quantity;

    const params: Record<string, string> = {
      symbol: binanceSymbol,
      side,
      type,
      quantity: qty,
      timestamp: Date.now().toString(),
      recvWindow: '5000',
    };

    if (type === 'LIMIT' && fitted.price !== undefined) {
      params.price = fitted.price;
      params.timeInForce = 'GTC';
    }

    this.logger.log(`Placing ${type} ${side} ${qty} ${binanceSymbol} on Binance`);

    const data = (await this.signedRequest('POST', '/api/v3/order', params)) as Record<string, unknown>;

    const binanceStatus = typeof data.status === 'string' ? data.status : 'FILLED';
    const filledQty = typeof data.executedQty === 'string' ? parseFloat(data.executedQty) : 0;
    const cumulativeQuote = typeof data.cummulativeQuoteQty === 'string' ? parseFloat(data.cummulativeQuoteQty) : 0;
    const quotedPrice = typeof data.price === 'string' ? parseFloat(data.price) : 0;
    // Market orders report price "0"; the real average is quote spent / base filled.
    const avgFillPrice =
      filledQty > 0 && cumulativeQuote > 0 ? cumulativeQuote / filledQty : quotedPrice > 0 ? quotedPrice : undefined;
    const orderId = typeof data.orderId === 'number' ? String(data.orderId) : typeof data.orderId === 'string' ? data.orderId : order.id;

    const updated: Order = {
      ...order,
      symbol: binanceSymbol,
      route: binanceSymbol,
      status: this.mapStatus(binanceStatus),
      filledSize: filledQty,
      avgFillPrice,
      // Binance answers with its own number; when it did not, `orderId` is our id and is not offered as the exchange's.
      ...(orderId !== order.id ? { exchangeOrderId: orderId } : {}),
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

  async cancel(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.ensureConfigured();
    if (requestedSymbol !== undefined && !isPlainSymbol(requestedSymbol)) return null;
    const symbol = requestedSymbol ?? this.defaultSymbol;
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
        symbol,
      };
      this.ws.broadcastOrder(cancelled);
      return cancelled;
    } catch (err) {
      this.logger.warn(`Cancel failed for ${orderId}: ${(err as Error).message}`);
      return null;
    }
  }

  async getOrder(orderId: string, requestedSymbol?: string): Promise<Order | null> {
    this.ensureConfigured();
    if (requestedSymbol !== undefined && !isPlainSymbol(requestedSymbol)) return null;
    try {
      const data = (await this.signedRequest('GET', '/api/v3/order', {
        symbol: requestedSymbol ?? this.defaultSymbol,
        orderId,
      })) as Record<string, unknown>;
      return this.binanceOrderToDomain(data);
    } catch {
      return null;
    }
  }

  /** One request per symbol (Binance needs the symbol for a cheap listing); one failing symbol never hides the others. */
  async getOpenOrders(_exchange?: ExchangeType, symbols?: string[]): Promise<Order[]> {
    this.ensureConfigured();
    const out: Order[] = [];
    for (const symbol of symbolsToQuery(symbols, this.defaultSymbol)) {
      try {
        const data = (await this.signedRequest('GET', '/api/v3/openOrders', {
          symbol,
        })) as unknown as Record<string, unknown>[];
        out.push(...(Array.isArray(data) ? data : []).map((o) => this.binanceOrderToDomain(o)));
      } catch (err) {
        this.logger.warn(`getOpenOrders failed for ${symbol}: ${(err as Error).message}`);
      }
    }
    return out;
  }

  /** Live account balances straight from Binance (the "Binance panel" view). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    this.ensureConfigured();
    try {
      const data = (await this.signedRequest('GET', '/api/v3/account', {})) as {
        balances?: Array<{ asset: string; free: string; locked: string }>;
      };
      return (data.balances ?? [])
        .map((b) => ({
          asset: b.asset,
          free: parseFloat(b.free) || 0,
          locked: parseFloat(b.locked) || 0,
        }))
        .filter((b) => b.free > 0 || b.locked > 0);
    } catch (err) {
      this.logger.warn(`getAccountBalance failed: ${(err as Error).message}`);
      return [];
    }
  }

  /** Recent executed trades for the default symbol, straight from Binance. */
  async getRecentTrades(limit = 20): Promise<Array<{
    id: string; orderId: string; price: number; qty: number; quoteQty: number;
    commission: number; commissionAsset: string; side: 'buy' | 'sell'; time: string;
  }>> {
    this.ensureConfigured();
    try {
      const data = (await this.signedRequest('GET', '/api/v3/myTrades', {
        symbol: this.defaultSymbol,
        limit: String(Math.min(Math.max(limit, 1), 100)),
      })) as unknown as Array<Record<string, unknown>>;
      return (Array.isArray(data) ? data : []).map((t) => ({
        id: String(t.id ?? ''),
        orderId: String(t.orderId ?? ''),
        price: parseFloat(String(t.price ?? '0')) || 0,
        qty: parseFloat(String(t.qty ?? '0')) || 0,
        quoteQty: parseFloat(String(t.quoteQty ?? '0')) || 0,
        commission: parseFloat(String(t.commission ?? '0')) || 0,
        commissionAsset: String(t.commissionAsset ?? ''),
        side: t.isBuyer === true ? 'buy' : 'sell',
        time: new Date(Number(t.time) || Date.now()).toISOString(),
      }));
    } catch (err) {
      this.logger.warn(`getRecentTrades failed: ${(err as Error).message}`);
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
        'Binance is not connected — connect your API keys in Settings.',
      );
    }
  }

  private requireSymbol(order: Order): string {
    const symbol = order.symbol;
    if (!symbol || !/^[A-Z0-9]{5,20}$/.test(symbol)) {
      throw new Error(`Order has no valid symbol ("${symbol ?? ''}"); refusing to send it to Binance.`);
    }
    return symbol;
  }

  /**
   * A symbol's trading rules from Binance's public `exchangeInfo`, cached per symbol (they change rarely, and a failed
   * lookup is never cached). Replaceable in tests.
   */
  rulesLoader: (symbol: string) => Promise<BinanceRules> = (symbol) => this.loadRules(symbol);
  private readonly rules = new Map<string, BinanceRules>();

  private async loadRules(symbol: string): Promise<BinanceRules> {
    const hit = this.rules.get(symbol);
    if (hit) return hit;
    let body: unknown;
    try {
      body = await getPublicJson(fetch, 'Binance', `${this.baseUrl}/api/v3/exchangeInfo?symbol=${symbol}`, 10_000);
    } catch {
      throw new OrderNotSentError(`Could not load Binance's trading rules for ${symbol}; nothing was sent.`);
    }
    const rules = parseBinanceRules(body, symbol);
    this.rules.set(symbol, rules);
    return rules;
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
      symbol: typeof o.symbol === 'string' ? o.symbol : undefined,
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
    // Circuit breaker: skip signed calls entirely while auth is known-bad.
    if (Date.now() < this.authBlockedUntil) {
      throw new Error(
        'Binance auth circuit open — credentials were rejected. Reconnect your API keys in Settings.',
      );
    }

    // buildSignedQuery injects recvWindow + timestamp and appends the HMAC signature.
    const target = `${path}?${buildSignedQuery(this.apiSecret, params)}`;

    const res = await fetch(this.baseUrl + target, {
      method,
      headers: this.headers(),
    });

    if (!res.ok) {
      const body = await res.text().catch(() => '');
      if (res.status === 401 || body.includes('"code":-2015')) {
        this.authBlockedUntil = Date.now() + 60_000;
        this.logger.error(
          'Binance rejected credentials (HTTP 401 / -2015). Pausing signed requests for 60s — reconnect your API keys in Settings.',
        );
      }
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
}
