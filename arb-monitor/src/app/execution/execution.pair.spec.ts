import { BadRequestException, ConflictException, UnprocessableEntityException } from '@nestjs/common';
import { ExecutionService } from './execution.service';
import { classifyHttpError } from './venues/venue';
import { VenueRegistry } from './venues/venue-registry';

const filledResult = async (order: any) => ({
  order: { ...order, status: 'filled', filledSize: order.size, avgFillPrice: 60_000, fills: [] },
  fill: undefined,
});

type Id = 'binance' | 'okx' | 'kucoin';

function venue(id: Id, over: Record<string, unknown> = {}) {
  return {
    id,
    label: id,
    isConfigured: true,
    execute: jest.fn(filledResult),
    cancel: jest.fn(async () => null),
    getOrder: jest.fn(),
    getOpenOrders: jest.fn(async () => []),
    getAccountBalance: jest.fn(async () => [{ asset: 'USDT', free: 10_000, locked: 0 }, { asset: 'BTC', free: 1, locked: 0 }]),
    classifyError: (e: unknown) => classifyHttpError(String((e as Error)?.message ?? e)),
    ...over,
  };
}

/** Buy on OKX at 60000, sell on Binance at 60200: about 33 bps gross, 13 bps net of the default taker fees (10 + 10). */
const PRICES: Record<string, { buy: number | null; sell: number | null }> = {
  okx: { buy: 60_000, sell: 59_990 },
  binance: { buy: 60_210, sell: 60_200 },
  kucoin: { buy: 60_005, sell: 59_995 },
};

function setup(over: { okx?: Record<string, unknown>; binance?: Record<string, unknown>; guard?: Record<string, unknown>; prices?: typeof PRICES } = {}) {
  const okx = venue('okx', over.okx);
  const binance = venue('binance', over.binance);
  const kucoin = venue('kucoin');
  const registry = new VenueRegistry([binance as never, okx as never, kucoin as never], ['binance', 'okx', 'kucoin']);
  const gateway = { broadcastOrder: jest.fn(), broadcastFill: jest.fn() };
  const db = { isReady: false, saveOrder: jest.fn(async (_o: unknown) => undefined), saveFill: jest.fn(async (_f: unknown) => undefined), loadFills: jest.fn(async () => []), markOrderCancelled: jest.fn(async () => 0) };
  const prices = over.prices ?? PRICES;
  const guardrails = {
    check: jest.fn(async (input: any) => ({ allowed: true, violations: [], notionalUsd: input.size * 60_000 })),
    referencePriceFor: jest.fn((ex: string, _s: string, side: 'buy' | 'sell') => prices[ex]?.[side] ?? null),
    ...over.guard,
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new ExecutionService(registry, gateway as never, db as never, guardrails as never, audit as never);
  return { service, okx, binance, kucoin, db, guardrails, audit };
}

const req = { symbol: 'BTCUSDT', size: 0.002, buyExchange: 'okx', sellExchange: 'binance' };

describe('ExecutionService.placePair: both legs go through', () => {
  it('buys on one exchange and sells on the other as market orders, and reports filled_both', async () => {
    const { service, okx, binance, db, audit } = setup();
    const r = await service.placePair(req, { ip: '203.0.113.9' });
    expect(r.outcome).toBe('filled_both');
    expect(r.policy).toBe('show');
    expect(okx.execute).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', side: 'buy', type: 'market', size: 0.002, symbol: 'BTCUSDT' }));
    expect(binance.execute).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'binance', side: 'sell', type: 'market', size: 0.002 }));
    expect(r.legs.buy).toMatchObject({ exchange: 'okx', side: 'buy', state: 'filled', filledSize: 0.002 });
    expect(r.legs.sell).toMatchObject({ exchange: 'binance', side: 'sell', state: 'filled' });
    expect(r.expectedNetBps).toBeCloseTo(((60_200 - 60_000) / 60_000) * 1e4 - 20, 6);
    expect(db.saveOrder).toHaveBeenCalledTimes(2);
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({
        action: 'order.pair', outcome: 'ok', ip: '203.0.113.9',
        detail: expect.objectContaining({ buyExchange: 'okx', sellExchange: 'binance', outcome: 'filled_both', policy: 'show' }),
      }),
    );
  });

  it('stores both legs under one pair id, as a pair placed from the ticket, or as the auto-trader\'s when it asked', async () => {
    const manual = setup();
    await manual.service.placePair(req);
    const [a, b] = manual.db.saveOrder.mock.calls.map((c) => c[0] as any);
    expect(a.pairId).toMatch(/^pair_/);
    expect(b.pairId).toBe(a.pairId);
    expect([a.source, b.source]).toEqual(['pair', 'pair']);
    expect(new Set([a.side, b.side])).toEqual(new Set(['buy', 'sell']));

    const auto = setup();
    await auto.service.placePair(req, { ip: null, source: 'trader' });
    expect(auto.db.saveOrder.mock.calls.map((c) => (c[0] as any).source)).toEqual(['trader', 'trader']);

    const another = setup();
    await another.service.placePair(req);
    expect((another.db.saveOrder.mock.calls[0][0] as any).pairId).not.toBe(a.pairId);
  });

  it('checks each leg against the guardrails, the second counting the first toward the daily limit', async () => {
    const { service, guardrails } = setup();
    await service.placePair(req);
    expect(guardrails.check).toHaveBeenCalledTimes(2);
    expect(guardrails.check.mock.calls[0][0]).toMatchObject({ exchange: 'okx', side: 'buy', pendingUsd: 0 });
    expect(guardrails.check.mock.calls[1][0]).toMatchObject({ exchange: 'binance', side: 'sell', pendingUsd: 0.002 * 60_000 });
  });
});

describe('ExecutionService.placePair: nothing is sent unless everything checks out', () => {
  it('refuses the same exchange on both legs and an unknown policy (400)', async () => {
    const { service, okx, binance } = setup();
    await expect(service.placePair({ ...req, sellExchange: 'okx' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(service.placePair({ ...req, ifOneLegFails: 'yolo' })).rejects.toBeInstanceOf(BadRequestException);
    expect(okx.execute).not.toHaveBeenCalled();
    expect(binance.execute).not.toHaveBeenCalled();
  });

  it('sends neither leg when either exchange is not connected (409)', async () => {
    const { service, okx, binance } = setup({ binance: { isConfigured: false } });
    await expect(service.placePair(req)).rejects.toBeInstanceOf(ConflictException);
    expect(okx.execute).not.toHaveBeenCalled();
    expect(binance.execute).not.toHaveBeenCalled();
  });

  it('sends neither leg when the second leg breaks a limit (422), even though the first would have passed', async () => {
    let calls = 0;
    const check = jest.fn(async (input: any) => {
      calls++;
      return calls === 2
        ? { allowed: false, violations: ['over the daily limit'], notionalUsd: 120 }
        : { allowed: true, violations: [], notionalUsd: input.size * 60_000 };
    });
    const { service, okx, binance } = setup({ guard: { check } });
    await expect(service.placePair(req)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(okx.execute).not.toHaveBeenCalled();
    expect(binance.execute).not.toHaveBeenCalled();
  });

  it('refuses when there is not enough USDT on the buy exchange or BTC on the sell exchange (422)', async () => {
    const poor = setup({ okx: { getAccountBalance: jest.fn(async () => [{ asset: 'USDT', free: 50, locked: 0 }]) } });
    await expect(poor.service.placePair(req)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'pair_insufficient_balance' }) });
    expect(poor.okx.execute).not.toHaveBeenCalled();
    expect(poor.binance.execute).not.toHaveBeenCalled();

    const noBtc = setup({ binance: { getAccountBalance: jest.fn(async () => [{ asset: 'BTC', free: 0.0001, locked: 0 }]) } });
    await expect(noBtc.service.placePair(req)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'pair_insufficient_balance' }) });
    expect(noBtc.okx.execute).not.toHaveBeenCalled();
  });

  it('fails closed when a balance cannot be read (422), sending nothing', async () => {
    const { service, okx, binance } = setup({ okx: { getAccountBalance: jest.fn().mockRejectedValue(new Error('down')) } });
    await expect(service.placePair(req)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'pair_balance_unknown' }) });
    expect(okx.execute).not.toHaveBeenCalled();
    expect(binance.execute).not.toHaveBeenCalled();
  });

  it('refuses a negative expected result after fees unless the owner accepted it', async () => {
    const losing = { ...PRICES, binance: { buy: 60_010, sell: 59_990 } };
    const refused = setup({ prices: losing });
    await expect(refused.service.placePair(req)).rejects.toMatchObject({ response: expect.objectContaining({ code: 'pair_negative_edge' }) });
    expect(refused.okx.execute).not.toHaveBeenCalled();

    const accepted = setup({ prices: losing });
    const r = await accepted.service.placePair({ ...req, acceptNegativeEdge: true });
    expect(r.outcome).toBe('filled_both');
    expect(r.expectedNetBps).toBeLessThan(0);
  });
});

describe('ExecutionService.placePair: when one leg does not fill', () => {
  const sellRefused = () => ({ execute: jest.fn().mockRejectedValue(new Error('Binance POST /api/v3/order -> HTTP 400: {"code":-2010}')) });

  it('show (default): reports the exposure and the closing order, and sends nothing further', async () => {
    const { service, okx, binance, audit } = setup({ binance: sellRefused() });
    const r = await service.placePair(req);
    expect(r.outcome).toBe('exposed');
    expect(r.legs.buy.state).toBe('filled');
    expect(r.legs.sell).toMatchObject({ state: 'failed', filledSize: 0 });
    expect(r.legs.sell.error?.code).toBe('exchange_rejected');
    expect(r.exposure).toMatchObject({ uncertain: false, close: { exchange: 'okx', side: 'sell', size: 0.002 } });
    expect(okx.execute).toHaveBeenCalledTimes(1);
    expect(binance.execute).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.pair', outcome: 'error', detail: expect.objectContaining({ outcome: 'exposed' }) }));
  });

  it('an unconfirmed leg makes the exposure uncertain and offers no closing order', async () => {
    const { service } = setup({ binance: { execute: jest.fn().mockRejectedValue(new Error('fetch failed')) } });
    const r = await service.placePair(req);
    expect(r.outcome).toBe('exposed');
    expect(r.legs.sell.state).toBe('unconfirmed');
    expect(r.exposure?.uncertain).toBe(true);
    expect(r.exposure?.close).toBeUndefined();
  });

  it('auto_close: sends the reverse market order itself and ends flat', async () => {
    const { service, okx } = setup({ binance: sellRefused() });
    const r = await service.placePair({ ...req, ifOneLegFails: 'auto_close' });
    expect(okx.execute).toHaveBeenCalledTimes(2);
    expect(okx.execute.mock.calls[1][0]).toMatchObject({ exchange: 'okx', side: 'sell', type: 'market', size: 0.002 });
    expect(r.autoClose).toEqual({ sent: true });
    expect(r.outcome).toBe('none');
    expect(r.exposure).toBeUndefined();
  });

  it('auto_close: the closing order is stored under the same pair id, so the pair\'s result includes it', async () => {
    const { service, db } = setup({ binance: sellRefused() });
    await service.placePair({ ...req, ifOneLegFails: 'auto_close' });
    const saved = db.saveOrder.mock.calls.map((c) => c[0] as any);
    expect(saved).toHaveLength(3); // buy filled, sell failed, closing sell filled
    expect(new Set(saved.map((o) => o.pairId)).size).toBe(1);
    expect(saved[0].pairId).toMatch(/^pair_/);
  });

  it('auto_close: if the reverse order fails, stays exposed and says so', async () => {
    let n = 0;
    const execute = jest.fn(async (o: any) => {
      n++;
      if (n === 2) throw new Error('OKX POST /api/v5/trade/order -> HTTP 400: {"code":"51008"}');
      return filledResult(o);
    });
    const { service } = setup({ okx: { execute }, binance: sellRefused() });
    const r = await service.placePair({ ...req, ifOneLegFails: 'auto_close' });
    expect(r.outcome).toBe('exposed');
    expect(r.autoClose?.sent).toBe(false);
    expect(r.autoClose?.error?.code).toBe('exchange_rejected');
    expect(r.exposure?.close).toMatchObject({ exchange: 'okx', side: 'sell' });
  });

  it('auto_close never fires when the exposure is uncertain', async () => {
    const { service, okx } = setup({ binance: { execute: jest.fn().mockRejectedValue(new Error('fetch failed')) } });
    const r = await service.placePair({ ...req, ifOneLegFails: 'auto_close' });
    expect(okx.execute).toHaveBeenCalledTimes(1);
    expect(r.autoClose).toBeUndefined();
    expect(r.exposure?.uncertain).toBe(true);
  });
});

describe('ExecutionService.placePair: sequential', () => {
  it('sends the second leg only after the first has filled', async () => {
    const { service, okx, binance } = setup();
    const r = await service.placePair({ ...req, ifOneLegFails: 'sequential', firstLeg: 'buy' });
    expect(r.outcome).toBe('filled_both');
    expect(okx.execute.mock.invocationCallOrder[0]).toBeLessThan(binance.execute.mock.invocationCallOrder[0]);
  });

  it('does not send the second leg when the first fails, and ends with nothing done', async () => {
    const { service, okx, binance } = setup({ okx: { execute: jest.fn().mockRejectedValue(new Error('OKX POST /x -> HTTP 400: {}')) } });
    const r = await service.placePair({ ...req, ifOneLegFails: 'sequential', firstLeg: 'buy' });
    expect(binance.execute).not.toHaveBeenCalled();
    expect(okx.execute).toHaveBeenCalledTimes(1);
    expect(r.outcome).toBe('none');
    expect(r.legs.sell.state).toBe('not_sent');
  });

  it('can start with the sell leg, and an exposed result follows when the buy then fails', async () => {
    const { service, okx, binance } = setup({ okx: { execute: jest.fn().mockRejectedValue(new Error('OKX POST /x -> HTTP 400: {}')) } });
    const r = await service.placePair({ ...req, ifOneLegFails: 'sequential', firstLeg: 'sell' });
    expect(binance.execute).toHaveBeenCalledTimes(1);
    expect(okx.execute).toHaveBeenCalledTimes(1);
    expect(r.outcome).toBe('exposed');
    expect(r.exposure?.close).toMatchObject({ exchange: 'binance', side: 'buy', size: 0.002 });
  });

  it('does not send the second leg when the first leg is unconfirmed', async () => {
    const { service, binance } = setup({ okx: { execute: jest.fn().mockRejectedValue(new Error('fetch failed')) } });
    const r = await service.placePair({ ...req, ifOneLegFails: 'sequential' });
    expect(binance.execute).not.toHaveBeenCalled();
    expect(r.outcome).toBe('exposed');
    expect(r.exposure?.uncertain).toBe(true);
  });
});
