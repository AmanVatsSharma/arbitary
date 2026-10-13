import {
  BadGatewayException, BadRequestException, ConflictException,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { ExecutionService } from './execution.service';
import { classifyHttpError } from './venues/venue';
import { VenueRegistry } from './venues/venue-registry';

const filled = async (order: any) => ({
  order: { ...order, status: 'filled', filledSize: order.size, avgFillPrice: 60000, fills: [] },
  fill: undefined,
});

function setup(over: {
  strategy?: Record<string, unknown>;
  guardrails?: Record<string, unknown>;
  enabled?: Array<'binance' | 'okx' | 'kucoin' | 'mexc'>;
  extraVenues?: Array<Record<string, unknown>>;
  db?: Record<string, unknown>;
} = {}) {
  const venueDouble = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
    id,
    label,
    isConfigured: true,
    execute: jest.fn(filled),
    cancel: jest.fn(async () => null),
    getOrder: jest.fn(),
    getOpenOrders: jest.fn(async () => []),
    getAccountBalance: jest.fn(async () => []),
    getRecentTrades: jest.fn(async () => []),
    classifyError: (e: unknown) => classifyHttpError(String((e as Error)?.message ?? e)),
    ...extra,
  });
  const strategy = venueDouble('binance', 'Binance', over.strategy);
  const extra = (over.extraVenues ?? []).map((v) => venueDouble(String(v.id), String(v.label ?? v.id), v));
  const registry = new VenueRegistry([strategy as never, ...(extra as never[])], over.enabled ?? ['binance']);
  const gateway = { broadcastOrder: jest.fn(), broadcastFill: jest.fn() };
  const db = {
    isReady: false,
    saveOrder: jest.fn(async (_order: unknown) => undefined),
    saveFill: jest.fn(async (_fill: unknown) => undefined),
    loadFills: jest.fn(async () => []),
    openOrderSymbols: jest.fn(async (_exchange: string) => [] as string[]),
    markOrderCancelled: jest.fn(async (_exchange: string, _id: string) => 1),
    ...over.db,
  };
  const guardrails = {
    check: jest.fn(async (_input: unknown) => ({ allowed: true, violations: [], notionalUsd: 120 })),
    ...over.guardrails,
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new ExecutionService(registry, gateway as never, db as never, guardrails as never, audit as never);
  return { service, strategy, extra, gateway, db, guardrails, audit };
}

const valid = { exchange: 'binance', symbol: 'BTCUSDT', side: 'buy' as const, type: 'market' as const, size: 0.002 };

describe('ExecutionService.placeOrder', () => {
  it('rejects an unknown exchange (400) and never reaches an exchange', async () => {
    const { service, strategy, guardrails } = setup();
    await expect(service.placeOrder({ ...valid, exchange: 'coinbase' })).rejects.toBeInstanceOf(BadRequestException);
    expect(guardrails.check).not.toHaveBeenCalled();
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('refuses an exchange that is not enabled on this server (400 exchange_not_enabled)', async () => {
    const { service, extra, guardrails, audit } = setup({ extraVenues: [{ id: 'okx', label: 'OKX' }] });
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'exchange_not_enabled' }),
    });
    expect(guardrails.check).not.toHaveBeenCalled();
    expect((extra[0] as any).execute).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'rejected', detail: expect.objectContaining({ code: 'exchange_not_enabled', exchange: 'okx' }) }),
    );
  });

  it('treats an enabled exchange with no adapter as not connected (409)', async () => {
    const { service, guardrails } = setup({ enabled: ['binance', 'okx'] });
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toBeInstanceOf(ConflictException);
    expect(guardrails.check).not.toHaveBeenCalled();
  });

  it('routes an order to the named exchange: guards, executes and stores it as that exchange', async () => {
    const { service, strategy, extra, guardrails, db } = setup({
      enabled: ['binance', 'okx'],
      extraVenues: [{ id: 'okx', label: 'OKX' }],
    });
    await service.placeOrder({ ...valid, exchange: 'okx' });
    expect((extra[0] as any).execute).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', symbol: 'BTCUSDT' }));
    expect(strategy.execute).not.toHaveBeenCalled();
    expect(guardrails.check).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', symbol: 'BTCUSDT' }));
    expect(db.saveOrder).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', status: 'filled' }));
  });

  it('names the exchange when it refuses an order', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('OKX POST /api/v5/trade/order -> HTTP 400: {"code":"51008"}'));
    const { service } = setup({ enabled: ['binance', 'okx'], extraVenues: [{ id: 'okx', label: 'OKX', execute }] });
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toThrow(/OKX rejected the order/);
  });

  it('requires an explicit symbol (400)', async () => {
    const { service, strategy } = setup();
    await expect(service.placeOrder({ ...valid, symbol: undefined })).rejects.toBeInstanceOf(BadRequestException);
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('returns 409 exchange_not_connected when no keys are connected', async () => {
    const { service, strategy, guardrails, audit } = setup({ strategy: { isConfigured: false } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(ConflictException);
    expect(guardrails.check).not.toHaveBeenCalled();
    expect(strategy.execute).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.place', outcome: 'rejected' }));
  });

  it('returns 422 with the violations when guardrails deny, and does not execute', async () => {
    const check = jest.fn(async () => ({ allowed: false, violations: ['too big'], notionalUsd: 999 }));
    const { service, strategy, audit } = setup({ guardrails: { check } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(strategy.execute).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'rejected', detail: expect.objectContaining({ violations: ['too big'] }) }),
    );
  });

  it('returns 503 and sends nothing when the database is down', async () => {
    const check = jest.fn().mockRejectedValue(new DatabaseUnavailableError());
    const { service, strategy } = setup({ guardrails: { check } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('executes a valid order with an explicit symbol, persists it with its notional, and audits', async () => {
    const { service, strategy, db, gateway, audit } = setup();
    const result = await service.placeOrder(valid, { ip: '203.0.113.9' });
    expect(strategy.execute).toHaveBeenCalledWith(
      expect.objectContaining({ exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 }),
    );
    expect(result.order.status).toBe('filled');
    expect(db.saveOrder).toHaveBeenCalledWith(
      expect.objectContaining({ exchange: 'binance', symbol: 'BTCUSDT', status: 'filled', notionalUsd: 120 }),
    );
    expect(gateway.broadcastOrder).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.place', outcome: 'ok', ip: '203.0.113.9' }));
  });

  it('stores the exchange\'s own order id, and that the order was typed by hand', async () => {
    const execute = jest.fn(async (order: any) => ({ order: { ...order, status: 'submitted', filledSize: 0, fills: [], exchangeOrderId: 'EX-77' }, fill: undefined }));
    const { service, db } = setup({ strategy: { execute } });
    await service.placeOrder({ ...valid, type: 'limit', price: 59000 });
    expect(db.saveOrder).toHaveBeenCalledWith(expect.objectContaining({ exchangeOrderId: 'EX-77', source: 'manual', status: 'submitted' }));
    expect((db.saveOrder.mock.calls[0][0] as any).pairId).toBeUndefined();
  });

  it('falls back to the fill\'s order id when the adapter did not name the exchange order', async () => {
    const execute = jest.fn(async (order: any) => ({
      order: { ...order, status: 'filled', filledSize: order.size, avgFillPrice: 60000, fills: [] },
      fill: { id: 'f1', orderId: 'EX-FILL', exchange: 'binance', side: 'buy', price: 60000, size: order.size, fee: 0, feeAsset: 'USDT', timestamp: 't' },
    }));
    const { service, db } = setup({ strategy: { execute } });
    await service.placeOrder(valid);
    expect(db.saveOrder).toHaveBeenCalledWith(expect.objectContaining({ exchangeOrderId: 'EX-FILL' }));
  });

  it('stores why a failed order failed, and that an unconfirmed one was not confirmed', async () => {
    const refused = setup({ strategy: { execute: jest.fn().mockRejectedValue(new Error('Binance POST /api/v3/order -> HTTP 400: {"code":-1013}')) } });
    await expect(refused.service.placeOrder(valid)).rejects.toBeInstanceOf(BadGatewayException);
    expect((refused.db.saveOrder.mock.calls[0][0] as any).reason).toMatch(/HTTP 400/);
    expect(refused.db.saveOrder).toHaveBeenCalledWith(expect.objectContaining({ source: 'manual' }));
    const unsure = setup({ strategy: { execute: jest.fn().mockRejectedValue(new Error('fetch failed')) } });
    await expect(unsure.service.placeOrder(valid)).rejects.toThrow();
    expect((unsure.db.saveOrder.mock.calls[0][0] as any).reason).toMatch(/Not confirmed by Binance/);
  });

  it('records a definitive Binance rejection as failed without counting it, and returns 502', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('Binance POST /api/v3/order → HTTP 400: {"code":-1013}'));
    const { service, db, audit } = setup({ strategy: { execute } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(BadGatewayException);
    const saved = db.saveOrder.mock.calls[0][0] as any;
    expect(saved.status).toBe('failed');
    expect(saved.notionalUsd).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'error' }));
  });

  it('records an UNCONFIRMED failure as unknown WITH its notional so the daily limit cannot undercount', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('fetch failed'));
    const { service, db } = setup({ strategy: { execute } });
    await expect(service.placeOrder(valid)).rejects.toThrow(/may or may not have been placed/);
    const saved = db.saveOrder.mock.calls[0][0] as any;
    expect(saved.status).toBe('unknown');
    expect(saved.notionalUsd).toBe(120);
  });

  it('runs concurrent placements one at a time', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const execute = jest
      .fn()
      .mockImplementationOnce(async (o: any) => {
        await gate;
        return filled(o);
      })
      .mockImplementation(filled);
    const { service, guardrails } = setup({ strategy: { execute } });
    const first = service.placeOrder(valid);
    const second = service.placeOrder(valid);
    await new Promise((r) => setImmediate(r));
    expect(guardrails.check).toHaveBeenCalledTimes(1); // the second waits for the first
    release();
    await Promise.all([first, second]);
    expect(guardrails.check).toHaveBeenCalledTimes(2);
  });
});

describe('ExecutionService read/cancel paths', () => {
  it.each(['getAccountBalance', 'getOpenOrders', 'getRecentTrades'] as const)('%s returns 409 when not connected', async (method) => {
    const { service } = setup({ strategy: { isConfigured: false } });
    await expect((service as any)[method]()).rejects.toBeInstanceOf(ConflictException);
  });

  it('marks the order cancelled in the ledger, found by the exchange id, once the exchange has cancelled it', async () => {
    const cancelled = { id: '77', exchange: 'binance', status: 'cancelled' };
    const done = setup({ strategy: { cancel: jest.fn(async () => cancelled) } });
    await done.service.cancelOrder('77', {}, 'binance', 'BTCUSDT');
    expect(done.db.markOrderCancelled).toHaveBeenCalledWith('binance', '77');
    const refused = setup({ strategy: { cancel: jest.fn(async () => null) } });
    await refused.service.cancelOrder('77');
    expect(refused.db.markOrderCancelled).not.toHaveBeenCalled();
  });

  it('cancel returns 409 when not connected and audits otherwise', async () => {
    await expect(setup({ strategy: { isConfigured: false } }).service.cancelOrder('1')).rejects.toBeInstanceOf(ConflictException);
    const { service, audit } = setup();
    await service.cancelOrder('1', { ip: '203.0.113.9' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.cancel' }));
  });
});

describe('ExecutionService per-exchange read paths', () => {
  const withOkx = (okx: Record<string, unknown> = {}, enabled: Array<'binance' | 'okx'> = ['binance', 'okx']) =>
    setup({ enabled, extraVenues: [{ id: 'okx', label: 'OKX', ...okx }] });

  it('reads the balance of the named exchange, and Binance by default', async () => {
    const { service, strategy, extra } = withOkx({ getAccountBalance: jest.fn(async () => [{ asset: 'USDT', free: 5, locked: 0 }]) });
    expect(await service.getAccountBalance('okx')).toEqual([{ asset: 'USDT', free: 5, locked: 0 }]);
    await service.getAccountBalance();
    expect(strategy.getAccountBalance).toHaveBeenCalledTimes(1);
    expect((extra[0] as any).getAccountBalance).toHaveBeenCalledTimes(1);
  });

  it('is a 409 naming the exchange when that exchange is not connected', async () => {
    const { service } = withOkx({ isConfigured: false });
    await expect(service.getAccountBalance('okx')).rejects.toMatchObject({ response: expect.objectContaining({ code: 'exchange_not_connected', message: expect.stringContaining('OKX') }) });
  });

  it('reads balances even for an exchange whose orders are switched off (connection check only)', async () => {
    const { service } = withOkx({ getAccountBalance: jest.fn(async () => []) }, ['binance']);
    await expect(service.getAccountBalance('okx')).resolves.toEqual([]);
  });

  it('lists the exchanges that currently have keys loaded', () => {
    const { service } = withOkx({ isConfigured: false });
    expect(service.connectedExchanges()).toEqual(['binance']);
    const both = withOkx();
    expect(both.service.connectedExchanges()).toEqual(['binance', 'okx']);
  });

  it('routes open orders and cancels to the named exchange', async () => {
    const { service, strategy, extra, audit } = withOkx({ getOpenOrders: jest.fn(async () => []), cancel: jest.fn(async () => ({ id: 'O1', status: 'cancelled' })) });
    await service.getOpenOrders('okx');
    expect((extra[0] as any).getOpenOrders).toHaveBeenCalled();
    expect(strategy.getOpenOrders).not.toHaveBeenCalled();
    await service.cancelOrder('O1', { ip: '203.0.113.9' }, 'okx');
    expect((extra[0] as any).cancel).toHaveBeenCalledWith('O1');
    expect(strategy.cancel).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.cancel', detail: expect.objectContaining({ exchange: 'okx' }) }));
  });

  it('rejects an unknown exchange name on the read paths (400)', async () => {
    const { service } = setup();
    await expect(service.getAccountBalance('coinbase' as never)).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.getOpenOrders('coinbase')).rejects.toBeInstanceOf(BadRequestException);
  });
});

describe('ExecutionService symbol-aware cancel and open orders', () => {
  const withOkx = (okx: Record<string, unknown> = {}, db: Record<string, unknown> = {}) =>
    setup({ enabled: ['binance', 'okx'], extraVenues: [{ id: 'okx', label: 'OKX', ...okx }], db });

  it('cancels in the market the caller names', async () => {
    const { service, strategy, audit } = setup();
    await service.cancelOrder('77', { ip: '203.0.113.9' }, 'binance', 'ETHUSDT');
    expect(strategy.cancel).toHaveBeenCalledWith('77', 'ETHUSDT');
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ action: 'order.cancel', detail: expect.objectContaining({ orderId: '77', symbol: 'ETHUSDT' }) }),
    );
  });

  it('cancels in the default market when no symbol is given, exactly as before', async () => {
    const { service, strategy } = setup();
    await service.cancelOrder('77');
    expect(strategy.cancel).toHaveBeenCalledWith('77');
  });

  it('refuses a malformed symbol (400) before anything is sent to the exchange', async () => {
    const { service, strategy, audit } = setup();
    await expect(service.cancelOrder('77', {}, 'binance', 'eth/usdt')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'symbol_invalid' }),
    });
    expect(strategy.cancel).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.cancel', outcome: 'rejected' }));
  });

  it('refuses a symbol OKX cannot trade (not USDT-quoted)', async () => {
    const { service, extra } = withOkx();
    await expect(service.cancelOrder('O1', {}, 'okx', 'ETHBTC')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'symbol_unsupported' }),
    });
    expect((extra[0] as any).cancel).not.toHaveBeenCalled();
  });

  it('lists open orders in every market the app has an unfinished order in, plus the default one', async () => {
    const openOrderSymbols = jest.fn(async (_exchange: string) => ['ETHUSDT', 'SOLUSDT']);
    const { service, extra } = withOkx({}, { openOrderSymbols });
    await service.getOpenOrders('okx');
    expect(openOrderSymbols).toHaveBeenCalledWith('okx');
    expect((extra[0] as any).getOpenOrders).toHaveBeenCalledWith('okx', ['BTCUSDT', 'ETHUSDT', 'SOLUSDT']);
  });

  it('does not repeat the default market when the ledger already has it', async () => {
    const { service, strategy } = setup({ db: { openOrderSymbols: jest.fn(async () => ['BTCUSDT', 'ETHUSDT']) } });
    await service.getOpenOrders();
    expect(strategy.getOpenOrders).toHaveBeenCalledWith('binance', ['BTCUSDT', 'ETHUSDT']);
  });

  it('still lists the default market when the ledger cannot be read', async () => {
    const { service, strategy } = setup({ db: { openOrderSymbols: jest.fn(async () => { throw new Error('db down'); }) } });
    await service.getOpenOrders();
    expect(strategy.getOpenOrders).toHaveBeenCalledWith('binance', ['BTCUSDT']);
  });
});
