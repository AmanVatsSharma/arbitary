import {
  BadGatewayException, BadRequestException, ConflictException, Injectable, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { ExchangeType, ExecutionResult, Order, OrderSide, OrderType } from '@arb-monitor/shared-types';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import { VENUE_LABEL } from '../microstructure/tick';
import { AuditService } from '../settings/audit.service';
import { GuardrailService } from './guardrail.service';
import { OrderRequestError, parseOrderRequest } from './order-request';
import { ALL_VENUES } from './venues/enabled-venues';
import type { ExchangeVenue } from './venues/venue';
import { VenueRegistry } from './venues/venue-registry';
import { WsEventsGateway } from './ws-events.gateway';

export interface PlaceOrderParams {
  exchange?: string;
  symbol?: string;
  side: OrderSide;
  size: number;
  price?: number;
  type?: OrderType;
}

export interface RequestContext {
  ip?: string | null;
}

const notConnected = (exchange: ExchangeType) => ({
  code: 'exchange_not_connected',
  message: `Connect ${VENUE_LABEL[exchange]} in Settings before placing orders.`,
});

@Injectable()
export class ExecutionService implements OnModuleInit {
  private readonly orders = new Map<string, Order>();
  private readonly fills: any[] = [];
  /** Serialises placements: no two orders race the daily-limit check. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly venues: VenueRegistry,
    private readonly wsGateway: WsEventsGateway,
    private readonly db: DatabaseService,
    private readonly guardrails: GuardrailService,
    private readonly audit: AuditService,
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

  /** The single choke point for placing an order. Everything else must go through here. */
  placeOrder(params: PlaceOrderParams, ctx: RequestContext = {}): Promise<ExecutionResult> {
    const run = this.tail.then(() => this.placeOrderNow(params, ctx));
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async placeOrderNow(params: PlaceOrderParams, ctx: RequestContext): Promise<ExecutionResult> {
    const ip = ctx.ip ?? null;

    let req;
    try {
      req = parseOrderRequest(params);
    } catch (err) {
      if (err instanceof OrderRequestError) {
        await this.audit.record({ ip, action: 'order.place', outcome: 'rejected', detail: { code: err.code } });
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
    const label = VENUE_LABEL[req.exchange];

    if (!this.venues.isEnabled(req.exchange)) {
      await this.audit.record({
        ip, action: 'order.place', outcome: 'rejected',
        detail: { code: 'exchange_not_enabled', exchange: req.exchange, symbol: req.symbol },
      });
      throw new BadRequestException({
        code: 'exchange_not_enabled',
        message: `Orders on ${label} are switched off on this server.`,
      });
    }

    const venue = this.venues.get(req.exchange);
    if (!venue || !venue.isConfigured) {
      const nc = notConnected(req.exchange);
      await this.audit.record({
        ip, action: 'order.place', outcome: 'rejected',
        detail: { code: nc.code, exchange: req.exchange, symbol: req.symbol },
      });
      throw new ConflictException(nc);
    }

    let guard;
    try {
      guard = await this.guardrails.check({
        exchange: req.exchange, symbol: req.symbol, side: req.side, type: req.type, size: req.size, limitPrice: req.price,
      });
    } catch (err) {
      if (err instanceof DatabaseUnavailableError) {
        throw new ServiceUnavailableException({
          code: 'database_unavailable',
          message: 'Order checks are unavailable because the database is down. No order was sent.',
        });
      }
      throw err;
    }
    if (!guard.allowed) {
      await this.audit.record({
        ip, action: 'order.place', outcome: 'rejected',
        detail: { exchange: req.exchange, symbol: req.symbol, side: req.side, size: req.size, violations: guard.violations },
      });
      throw new UnprocessableEntityException({
        code: 'order_limits_exceeded',
        message: guard.violations.join('; '),
        violations: guard.violations,
      });
    }

    const now = new Date().toISOString();
    const order: Order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      exchange: req.exchange,
      symbol: req.symbol,
      side: req.side,
      type: req.type,
      size: req.size,
      price: req.price,
      status: 'pending',
      requestedSize: req.size,
      filledSize: 0,
      createdAt: now,
      updatedAt: now,
      fills: [],
    };
    this.orders.set(order.id, order);

    try {
      const result = await venue.execute(order);
      this.wsGateway.broadcastOrder(result.order);

      await this.db.saveOrder({
        id: result.order.id,
        exchange: req.exchange,
        symbol: req.symbol,
        side: result.order.side,
        type: result.order.type,
        size: result.order.size,
        price: result.order.price,
        status: result.order.status,
        requestedSize: result.order.requestedSize,
        filledSize: result.order.filledSize,
        avgFillPrice: result.order.avgFillPrice,
        notionalUsd: guard.notionalUsd ?? undefined,
      });

      if (result.fill) {
        this.fills.push(result.fill);
        this.wsGateway.broadcastFill(result.fill);
        await this.db.saveFill({
          id: result.fill.id ?? `fill_${result.order.id}`,
          orderId: result.order.id,
          exchange: result.fill.exchange ?? req.exchange,
          symbol: req.symbol,
          side: result.fill.side ?? result.order.side,
          price: result.fill.price,
          size: result.fill.size,
          fee: result.fill.fee,
          feeAsset: result.fill.feeAsset,
        });
      }

      await this.audit.record({
        ip, action: 'order.place', outcome: 'ok',
        detail: {
          orderId: result.order.id, exchange: req.exchange, symbol: req.symbol, side: req.side, type: req.type,
          size: req.size, notionalUsd: guard.notionalUsd, status: result.order.status,
        },
      });
      return result;
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      // A definitive refusal (the venue says so) is stored as failed. Anything else (timeout, 5xx, network)
      // is ambiguous: the order may exist, so it is stored as unknown and still counts toward the daily limit.
      const definitive = venue.classifyError(error) === 'definitive';
      order.status = 'failed';
      order.reason = definitive ? message.slice(0, 300) : `Not confirmed by ${label} — it may have been placed`;
      order.updatedAt = new Date().toISOString();
      this.wsGateway.broadcastOrder(order);

      await this.db.saveOrder({
        id: order.id, exchange: req.exchange, symbol: req.symbol, side: order.side, type: order.type,
        size: order.size, price: order.price,
        status: definitive ? 'failed' : 'unknown',
        requestedSize: order.requestedSize, filledSize: order.filledSize,
        notionalUsd: definitive ? undefined : guard.notionalUsd ?? undefined,
      });
      await this.audit.record({
        ip, action: 'order.place', outcome: 'error',
        detail: { exchange: req.exchange, symbol: req.symbol, side: req.side, size: req.size, definitive, message: message.slice(0, 200) },
      });

      throw new BadGatewayException({
        code: definitive ? 'exchange_rejected' : 'exchange_unconfirmed',
        message: definitive
          ? `${label} rejected the order: ${message.slice(0, 250)}`
          : `${label} did not confirm the order. It may or may not have been placed — check your ${label} open orders and trade history before retrying.`,
      });
    }
  }

  async cancelOrder(orderId: string, ctx: RequestContext = {}, exchange?: string): Promise<Order | null> {
    const id = this.exchangeOrDefault(exchange);
    const venue = this.connectedVenue(id);
    const result = await venue.cancel(orderId);
    if (result) this.wsGateway.broadcastOrder(result);
    await this.audit.record({
      ip: ctx.ip ?? null, action: 'order.cancel', outcome: result ? 'ok' : 'error', detail: { orderId, exchange: id },
    });
    return result;
  }

  getOrder(id: string): Order | undefined {
    return this.orders.get(id);
  }

  async getOpenOrders(exchange?: string): Promise<Order[]> {
    return this.connectedVenue(this.exchangeOrDefault(exchange)).getOpenOrders();
  }

  /** Live balances of one exchange (Binance by default). Needs keys, but not that orders are switched on. */
  async getAccountBalance(exchange?: string): Promise<Array<{ asset: string; free: number; locked: number }>> {
    const venue = this.connectedVenue(this.exchangeOrDefault(exchange));
    return venue.getAccountBalance ? venue.getAccountBalance() : [];
  }

  /** Live Binance trade history for the default symbol. */
  async getRecentTrades(limit = 20): Promise<unknown[]> {
    const s = this.connectedVenue('binance') as unknown as { getRecentTrades?: (limit?: number) => Promise<unknown[]> };
    return s.getRecentTrades ? s.getRecentTrades(limit) : [];
  }

  getAllFills(): any[] {
    return [...this.fills].reverse();
  }

  isLiveConfigured(): boolean {
    return this.venues.get('binance')?.isConfigured ?? false;
  }

  /** The exchanges that currently have keys loaded, in registry order. */
  connectedExchanges(): ExchangeType[] {
    return this.venues.all().filter((v) => v.isConfigured).map((v) => v.id);
  }

  private exchangeOrDefault(raw?: string): ExchangeType {
    if (raw === undefined || raw === null || raw === '') return 'binance';
    if (!ALL_VENUES.includes(raw as ExchangeType)) {
      throw new BadRequestException({
        code: 'exchange_not_supported',
        message: 'Unknown exchange. Use binance, okx, kucoin or mexc.',
      });
    }
    return raw as ExchangeType;
  }

  private connectedVenue(exchange: ExchangeType): ExchangeVenue {
    const venue = this.venues.get(exchange);
    if (!venue || !venue.isConfigured) throw new ConflictException(notConnected(exchange));
    return venue;
  }
}
