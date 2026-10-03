import {
  BadGatewayException, BadRequestException, ConflictException,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { ExecutionService } from './execution.service';

const filled = async (order: any) => ({
  order: { ...order, status: 'filled', filledSize: order.size, avgFillPrice: 60000, fills: [] },
  fill: undefined,
});

function setup(over: { strategy?: Record<string, unknown>; guardrails?: Record<string, unknown> } = {}) {
  const strategy = {
    isConfigured: true,
    execute: jest.fn(filled),
    cancel: jest.fn(async () => null),
    getOrder: jest.fn(),
    getOpenOrders: jest.fn(async () => []),
    getAccountBalance: jest.fn(async () => []),
    getRecentTrades: jest.fn(async () => []),
    ...over.strategy,
  };
  const gateway = { broadcastOrder: jest.fn(), broadcastFill: jest.fn() };
  const db = {
    isReady: false,
    saveOrder: jest.fn(async (_order: unknown) => undefined),
    saveFill: jest.fn(async (_fill: unknown) => undefined),
    loadFills: jest.fn(async () => []),
  };
  const guardrails = {
    check: jest.fn(async () => ({ allowed: true, violations: [], notionalUsd: 120 })),
    ...over.guardrails,
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new ExecutionService(strategy as never, gateway as never, db as never, guardrails as never, audit as never);
  return { service, strategy, gateway, db, guardrails, audit };
}

const valid = { exchange: 'binance', symbol: 'BTCUSDT', side: 'buy' as const, type: 'market' as const, size: 0.002 };

describe('ExecutionService.placeOrder', () => {
  it('rejects any exchange other than binance (400) and never reaches Binance', async () => {
    const { service, strategy, guardrails } = setup();
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toBeInstanceOf(BadRequestException);
    expect(guardrails.check).not.toHaveBeenCalled();
    expect(strategy.execute).not.toHaveBeenCalled();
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

  it('cancel returns 409 when not connected and audits otherwise', async () => {
    await expect(setup({ strategy: { isConfigured: false } }).service.cancelOrder('1')).rejects.toBeInstanceOf(ConflictException);
    const { service, audit } = setup();
    await service.cancelOrder('1', { ip: '203.0.113.9' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.cancel' }));
  });
});
