import {
  BadGatewayException, BadRequestException, ConflictException, Injectable, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type {
  ExchangeType, ExecutionResult, Order, OrderSide, OrderSource, OrderType, PairLeg, PairResult,
} from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import { VENUE_LABEL } from '../microstructure/tick';
import { AuditService } from '../settings/audit.service';
import type { GuardResult } from './guardrail';
import { GuardrailService } from './guardrail.service';
import { OrderRequestError, parseOrderRequest, parseSymbolOnly, type ParsedOrderRequest } from './order-request';
import { expectedEdge, PairRequestError, parsePairRequest, summarisePair, type ParsedPairRequest } from './pair';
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
  /** Set by the auto-trader, so its orders are told apart in the history. Anything else is a person at the ticket. */
  source?: 'trader';
}

/** What the order history records about where an order came from. */
interface OrderLink {
  source: OrderSource;
  /** The pair this order is a leg of (or the closing order of), when it is one. */
  pairId?: string;
}

/** An order that has passed every check and has not been sent yet. */
interface Prepared {
  req: ParsedOrderRequest;
  venue: ExchangeVenue;
  label: string;
  guard: GuardResult;
  order: Order;
  ip: string | null;
  link: OrderLink;
}

interface LegAttempt {
  result?: ExecutionResult;
  error?: { code: string; message: string };
}

const errorOf = (e: unknown): { code: string; message: string } => {
  const body = (e as { getResponse?: () => unknown })?.getResponse?.() as { code?: unknown; message?: unknown } | undefined;
  if (body && typeof body === 'object' && typeof body.code === 'string') {
    return { code: body.code, message: typeof body.message === 'string' ? body.message : String((e as Error).message) };
  }
  return { code: 'internal_error', message: String((e as Error)?.message ?? e).slice(0, 300) };
};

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

  /** Everything that can refuse an order, in order, without sending anything. */
  private async prepare(params: PlaceOrderParams, ctx: RequestContext, pendingUsd = 0, link: OrderLink = { source: 'manual' }): Promise<Prepared> {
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
        pendingUsd,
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
    return { req, venue, label, guard, order, ip, link };
  }

  /** Sends a prepared order, then persists and audits it. A failure is classified exactly as before. */
  private async send(p: Prepared): Promise<ExecutionResult> {
    const { req, venue, label, guard, order, ip, link } = p;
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
        exchangeOrderId: result.order.exchangeOrderId ?? result.fill?.orderId,
        source: link.source,
        pairId: link.pairId,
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
        reason: order.reason, source: link.source, pairId: link.pairId,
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

  private async placeOrderNow(params: PlaceOrderParams, ctx: RequestContext): Promise<ExecutionResult> {
    return this.send(await this.prepare(params, ctx));
  }

  /**
   * Buys on one exchange and sells on another. Phase one prepares both legs (every refusal that can happen before
   * an order is sent, then balances and the expected edge): nothing is sent unless all of it passes. Phase two
   * sends the legs the way the owner chose for the case where one does not fill. Both legs are market orders and
   * go through the same persist and audit path as a single order.
   */
  placePair(input: Record<string, unknown>, ctx: RequestContext = {}): Promise<PairResult> {
    const run = this.tail.then(() => this.placePairNow(input, ctx));
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async placePairNow(input: Record<string, unknown>, ctx: RequestContext): Promise<PairResult> {
    const ip = ctx.ip ?? null;
    let req: ParsedPairRequest;
    try {
      req = parsePairRequest(input ?? {});
    } catch (err) {
      if (err instanceof PairRequestError) {
        await this.audit.record({ ip, action: 'order.pair', outcome: 'rejected', detail: { code: err.code } });
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }
    const refuse = async (code: string, message: string): Promise<never> => {
      await this.audit.record({
        ip, action: 'order.pair', outcome: 'rejected',
        detail: { code, symbol: req.symbol, size: req.size, buyExchange: req.buyExchange, sellExchange: req.sellExchange },
      });
      throw new UnprocessableEntityException({ code, message });
    };

    // Phase one: nothing is sent until every check on both legs has passed.
    const leg = (exchange: ExchangeType, side: 'buy' | 'sell') => ({ exchange, symbol: req.symbol, side, type: 'market' as const, size: req.size });
    // Both legs, and the closing order if one is needed, share one pair id so the history can add them up.
    const link: OrderLink = { source: ctx.source === 'trader' ? 'trader' : 'pair', pairId: `pair_${Date.now()}_${Math.random().toString(36).slice(2, 7)}` };
    const buyP = await this.prepare(leg(req.buyExchange, 'buy'), ctx, 0, link);
    const sellP = await this.prepare(leg(req.sellExchange, 'sell'), ctx, buyP.guard.notionalUsd ?? 0, link);

    const [buyBal, sellBal] = await Promise.all([this.balancesOf(buyP.venue), this.balancesOf(sellP.venue)]);
    if (!buyBal || !sellBal) {
      return refuse('pair_balance_unknown', `Could not read the balance on ${!buyBal ? buyP.label : sellP.label}, so no order was sent.`);
    }
    const baseAsset = req.symbol.replace(/USDT$/, '');
    const need = buyP.guard.notionalUsd ?? 0;
    const usdtFree = buyBal.find((b) => b.asset === 'USDT')?.free ?? 0;
    if (usdtFree < need) {
      return refuse('pair_insufficient_balance', `Not enough USDT on ${buyP.label} to buy: ${usdtFree.toFixed(2)} available, about ${need.toFixed(2)} needed. No order was sent.`);
    }
    const baseFree = sellBal.find((b) => b.asset === baseAsset)?.free ?? 0;
    if (baseFree < req.size) {
      return refuse('pair_insufficient_balance', `Not enough ${baseAsset} on ${sellP.label} to sell: ${baseFree} available, ${req.size} needed. No order was sent.`);
    }

    const buyAsk = this.guardrails.referencePriceFor(req.buyExchange, req.symbol, 'buy');
    const sellBid = this.guardrails.referencePriceFor(req.sellExchange, req.symbol, 'sell');
    const edge = expectedEdge(
      buyAsk ?? NaN, sellBid ?? NaN, appConfig.takerFeeBps[req.buyExchange], appConfig.takerFeeBps[req.sellExchange],
    );
    if (edge.netBps !== null && edge.netBps < 0 && !req.acceptNegativeEdge) {
      return refuse(
        'pair_negative_edge',
        `At the current prices this loses ${Math.abs(edge.netBps).toFixed(2)} bps after both fees (${buyP.label} ask ${buyAsk}, ${sellP.label} bid ${sellBid}). Confirm that you accept a loss to go ahead.`,
      );
    }

    // Phase two: send, the way the owner chose.
    const attempt = async (p: Prepared): Promise<LegAttempt> => {
      try {
        return { result: await this.send(p) };
      } catch (e) {
        return { error: errorOf(e) };
      }
    };
    let buyA: LegAttempt | null;
    let sellA: LegAttempt | null;
    if (req.ifOneLegFails === 'sequential') {
      const buyFirst = req.firstLeg === 'buy';
      const first = await attempt(buyFirst ? buyP : sellP);
      const firstFilled = !!first.result && first.result.order.filledSize > 0;
      const second = firstFilled ? await attempt(buyFirst ? sellP : buyP) : null;
      [buyA, sellA] = buyFirst ? [first, second] : [second, first];
    } else {
      [buyA, sellA] = await Promise.all([attempt(buyP), attempt(sellP)]);
    }

    const buyLeg = this.legOf(buyP, 'buy', buyA);
    const sellLeg = this.legOf(sellP, 'sell', sellA);
    let { outcome, exposure } = summarisePair(req.symbol, buyLeg, sellLeg);

    let autoClose: PairResult['autoClose'];
    if (req.ifOneLegFails === 'auto_close' && outcome === 'exposed' && exposure && !exposure.uncertain && exposure.close) {
      const close = exposure.close;
      try {
        // The reverse order goes through the same checks as any other order, so it can be refused too.
        const prep = await this.prepare({ exchange: close.exchange, symbol: req.symbol, side: close.side, type: 'market', size: close.size }, ctx, 0, link);
        const res = await this.send(prep);
        autoClose = { sent: true };
        const left = close.size - res.order.filledSize;
        if (left <= 1e-9) {
          outcome = 'none';
          exposure = undefined;
        } else {
          exposure = { ...exposure, description: `${exposure.description} The automatic closing order filled only part of it.`, close: { ...close, size: left } };
        }
      } catch (e) {
        autoClose = { sent: false, error: errorOf(e) };
      }
    }

    await this.audit.record({
      ip,
      action: 'order.pair',
      outcome: outcome === 'filled_both' ? 'ok' : 'error',
      detail: {
        symbol: req.symbol, size: req.size, buyExchange: req.buyExchange, sellExchange: req.sellExchange,
        policy: req.ifOneLegFails, outcome, buyOrderId: buyLeg.orderId, sellOrderId: sellLeg.orderId,
        buyState: buyLeg.state, sellState: sellLeg.state, expectedNetBps: edge.netBps, autoClose,
      },
    });

    return {
      outcome,
      policy: req.ifOneLegFails,
      symbol: req.symbol,
      legs: { buy: buyLeg, sell: sellLeg },
      expectedNetBps: edge.netBps,
      ...(exposure ? { exposure } : {}),
      ...(autoClose ? { autoClose } : {}),
    };
  }

  private async balancesOf(venue: ExchangeVenue): Promise<Array<{ asset: string; free: number; locked: number }> | null> {
    if (!venue.getAccountBalance) return null;
    try {
      return await venue.getAccountBalance();
    } catch {
      return null;
    }
  }

  private legOf(p: Prepared, side: 'buy' | 'sell', a: LegAttempt | null): PairLeg {
    const head = { exchange: p.req.exchange, side };
    if (!a) return { ...head, state: 'not_sent', filledSize: 0 };
    if (a.error) {
      return { ...head, state: a.error.code === 'exchange_unconfirmed' ? 'unconfirmed' : 'failed', filledSize: 0, error: a.error };
    }
    const o = (a.result as ExecutionResult).order;
    const filled = o.filledSize ?? 0;
    const state: PairLeg['state'] =
      o.status === 'filled' ? 'filled'
        : o.status === 'partially_filled' || filled > 0 ? 'partial'
          : o.status === 'cancelled' || o.status === 'failed' ? 'failed'
            : 'open';
    return { ...head, state, filledSize: filled, avgFillPrice: o.avgFillPrice, orderId: o.id };
  }

  /**
   * `symbol` is the market the order is in (ETHUSDT). The id that arrives here is the exchange's own order id, taken
   * from the open-orders list whose rows carry their symbol, so the caller passes it along; the exchange checks that
   * the id and symbol belong together. Absent means the default symbol, as before.
   */
  async cancelOrder(orderId: string, ctx: RequestContext = {}, exchange?: string, symbol?: string): Promise<Order | null> {
    const id = this.exchangeOrDefault(exchange);
    const ip = ctx.ip ?? null;
    if (symbol !== undefined) {
      try {
        parseSymbolOnly(id, symbol);
      } catch (err) {
        if (err instanceof OrderRequestError) {
          await this.audit.record({ ip, action: 'order.cancel', outcome: 'rejected', detail: { orderId, exchange: id, code: err.code } });
          throw new BadRequestException({ code: err.code, message: err.message });
        }
        throw err;
      }
    }
    const venue = this.connectedVenue(id);
    const result = symbol === undefined ? await venue.cancel(orderId) : await venue.cancel(orderId, symbol);
    if (result) {
      this.wsGateway.broadcastOrder(result);
      // The id here is the exchange's own: the ledger row that holds it was an open order and is now cancelled.
      await this.db.markOrderCancelled(id, orderId).catch(() => 0);
    }
    await this.audit.record({
      ip, action: 'order.cancel', outcome: result ? 'ok' : 'error', detail: { orderId, exchange: id, symbol },
    });
    return result;
  }

  getOrder(id: string): Order | undefined {
    return this.orders.get(id);
  }

  /** Open orders of one exchange in every market this app has an unfinished order in, plus the default market. */
  async getOpenOrders(exchange?: string): Promise<Order[]> {
    const id = this.exchangeOrDefault(exchange);
    const venue = this.connectedVenue(id);
    return venue.getOpenOrders(id, await this.marketsToList(id));
  }

  private async marketsToList(exchange: ExchangeType): Promise<string[]> {
    const fallback = `${appConfig.baseAsset}${appConfig.quoteAsset}`;
    try {
      return [...new Set([fallback, ...(await this.db.openOrderSymbols(exchange))])];
    } catch {
      return [fallback]; // the ledger is history, not authority: never fail the listing because it is unreadable
    }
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
