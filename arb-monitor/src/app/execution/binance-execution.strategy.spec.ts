import { BinanceExecutionStrategy } from './binance-execution.strategy';

const KEY = 'K'.repeat(64);
const SECRET = 'S'.repeat(64);

const resp = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

function make() {
  const gateway = { broadcastOrder: jest.fn() };
  const strategy = new BinanceExecutionStrategy(gateway as never);
  strategy.configure(KEY, SECRET);
  return { strategy, gateway };
}

const marketBuy = (over: Record<string, unknown> = {}) =>
  ({
    id: 'ord_1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002,
    status: 'pending', requestedSize: 0.002, filledSize: 0, fills: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...over,
  }) as never;

describe('BinanceExecutionStrategy', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.BINANCE_BASE_URL;
  });

  it('toggles configured state with configure/disconnect', () => {
    const strategy = new BinanceExecutionStrategy({ broadcastOrder: jest.fn() } as never);
    expect(strategy.isConfigured).toBe(false);
    strategy.configure(KEY, SECRET);
    expect(strategy.isConfigured).toBe(true);
    strategy.disconnect();
    expect(strategy.isConfigured).toBe(false);
  });

  it('refuses an order without a valid symbol and never calls the network', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy({ symbol: undefined }))).rejects.toThrow(/valid symbol/);
    await expect(strategy.execute(marketBuy({ symbol: 'btc/usdt' }))).rejects.toThrow(/valid symbol/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('always targets Binance mainnet, even if BINANCE_BASE_URL points at the testnet', async () => {
    process.env.BINANCE_BASE_URL = 'https://testnet.binance.vision';
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ orderId: 1, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await strategy.execute(marketBuy());
    expect(fetchMock.mock.calls[0][0]).toMatch(/^https:\/\/api\.binance\.com\/api\/v3\/order\?/);
  });

  it('sends a signed POST carrying the API key header and the order fields', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ orderId: 1, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await strategy.execute(marketBuy());
    const [url, init] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.pathname).toBe('/api/v3/order');
    expect(u.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(u.searchParams.get('side')).toBe('BUY');
    expect(u.searchParams.get('type')).toBe('MARKET');
    expect(u.searchParams.get('quantity')).toBe('0.002');
    expect(u.searchParams.get('signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(u.searchParams.has('price')).toBe(false);
    expect(init.method).toBe('POST');
    expect(init.headers['X-MBX-APIKEY']).toBe(KEY);
    expect(url).not.toContain(SECRET);
  });

  it("derives a market order's average price from cummulativeQuoteQty / executedQty", async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        resp({ orderId: 7, status: 'FILLED', executedQty: '0.002', cummulativeQuoteQty: '120.5', price: '0.00000000', clientOrderId: 'c1' }),
      )
      .mockResolvedValue(resp([])) as never;
    const { strategy } = make();
    const { order, fill } = await strategy.execute(marketBuy());
    expect(order.status).toBe('filled');
    expect(order.symbol).toBe('BTCUSDT');
    expect(order.avgFillPrice).toBeCloseTo(60250, 6);
    expect(fill?.price).toBeCloseTo(60250, 6);
  });

  it('does not report a fill when nothing executed', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(resp({ orderId: 8, status: 'NEW', executedQty: '0' })) as never;
    const { strategy } = make();
    const { order, fill } = await strategy.execute(marketBuy());
    expect(order.status).toBe('submitted');
    expect(fill).toBeUndefined();
  });

  it('throws when Binance rejects the order so the caller can record a failure', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(resp({ code: -1013, msg: 'Filter failure: NOTIONAL' }, 400)) as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy())).rejects.toThrow(/HTTP 400/);
  });

  it('opens the auth circuit for 60 s after a 401 and then refuses without calling Binance', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ code: -2015, msg: 'Invalid API-key' }, 401));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy())).rejects.toThrow(/HTTP 401/);
    await expect(strategy.execute(marketBuy())).rejects.toThrow(/circuit/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('configure() with fresh credentials closes the auth circuit', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(resp({}, 401))
      .mockResolvedValueOnce(resp({ orderId: 9, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy())).rejects.toThrow();
    strategy.configure(KEY, SECRET);
    await expect(strategy.execute(marketBuy())).resolves.toBeDefined();
  });
});
