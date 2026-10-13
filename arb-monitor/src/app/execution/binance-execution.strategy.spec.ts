import { readFileSync } from 'fs';
import { join } from 'path';
import { BinanceExecutionStrategy } from './binance-execution.strategy';
import { parseBinanceRules } from './binance-rules';
import { OrderNotSentError } from './venues/venue';

const KEY = 'K'.repeat(64);
const SECRET = 'S'.repeat(64);

const resp = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

// Binance's real per-symbol rules (captured 2026-10-10). Orders are fitted to them before anything is sent.
const rulesFixture = (symbol: string) => parseBinanceRules(JSON.parse(readFileSync(join(__dirname, '__fixtures__', `binance-exchangeinfo-${symbol}.json`), 'utf8')), symbol);
const BTC_RULES = rulesFixture('BTCUSDT');
const DOGE_RULES = rulesFixture('DOGEUSDT');

function make() {
  const gateway = { broadcastOrder: jest.fn() };
  const strategy = new BinanceExecutionStrategy(gateway as never);
  strategy.configure(KEY, SECRET);
  // The tests below look at the order call itself, so they are given BTC's rules without a lookup.
  strategy.rulesLoader = async () => BTC_RULES;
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
    expect(order.exchangeOrderId).toBe('7');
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

describe('BinanceExecutionStrategy read paths for any symbol', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const ethRow = (id: number) => ({ symbol: 'ETHUSDT', orderId: id, side: 'BUY', type: 'LIMIT', origQty: '1', executedQty: '0', price: '2000', status: 'NEW', time: 1700000000000, updateTime: 1700000000500 });
  const urlsOf = (fetchMock: jest.Mock) => fetchMock.mock.calls.map((c) => String(c[0]));

  it('cancels and looks up an order on the symbol it is given', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(resp({ symbol: 'ETHUSDT', orderId: 77, status: 'CANCELED' }))
      .mockResolvedValueOnce(resp(ethRow(77)));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    const cancelled = await strategy.cancel('77', 'ETHUSDT');
    expect(cancelled).toMatchObject({ status: 'cancelled', symbol: 'ETHUSDT', route: 'ETHUSDT' });
    expect(fetchMock.mock.calls[0][1].method).toBe('DELETE');
    expect(urlsOf(fetchMock)[0]).toContain('symbol=ETHUSDT');
    expect(urlsOf(fetchMock)[0]).toContain('orderId=77');
    expect((await strategy.getOrder('77', 'ETHUSDT'))?.symbol).toBe('ETHUSDT');
    expect(urlsOf(fetchMock)[1]).toContain('symbol=ETHUSDT');
  });

  it('keeps using the default symbol when none is given', async () => {
    const fetchMock = jest.fn().mockResolvedValue(resp([]));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await strategy.getOpenOrders();
    expect(urlsOf(fetchMock)).toHaveLength(1);
    expect(urlsOf(fetchMock)[0]).toContain('symbol=BTCUSDT');
  });

  it('lists open orders for each symbol it is asked about and skips one that fails', async () => {
    const fetchMock = jest.fn()
      .mockResolvedValueOnce(resp([ethRow(5)]))
      .mockResolvedValueOnce(resp({ code: -1003 }, 500));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    const open = await strategy.getOpenOrders(undefined, ['ETHUSDT', 'SOLUSDT']);
    expect(open.map((o) => o.id)).toEqual(['5']);
    expect(urlsOf(fetchMock).map((u) => /symbol=([A-Z0-9]+)/.exec(u)?.[1])).toEqual(['ETHUSDT', 'SOLUSDT']);
  });

  it('sends nothing for a symbol that is not in the plain form', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const { strategy } = make();
    expect(await strategy.cancel('77', 'eth/usdt')).toBeNull();
    expect(await strategy.getOrder('77', 'eth/usdt')).toBeNull();
    expect(fetchMock).not.toHaveBeenCalled();
  });
});

describe('BinanceExecutionStrategy fits every order to the symbol\'s own rules', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
  });
  const urlOf = (fetchMock: jest.Mock, n: number) => new URL(String(fetchMock.mock.calls[n][0]));
  const dogeOrder = (over: Record<string, unknown> = {}) => marketBuy({ symbol: 'DOGEUSDT', type: 'limit', size: 150.7, price: 0.086249, ...over });
  const withDoge = () => {
    const made = make();
    made.strategy.rulesLoader = async () => DOGE_RULES;
    return made;
  };

  it('sends a limit price on the symbol\'s tick and a size on its step (a DOGE limit was once sent as 0.09)', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ orderId: 1, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    await withDoge().strategy.execute(dogeOrder());
    expect(urlOf(fetchMock, 0).searchParams.get('price')).toBe('0.08625');
    expect(urlOf(fetchMock, 0).searchParams.get('quantity')).toBe('150');
  });

  it('refuses, sending nothing and as a definitive refusal, when the size is below the symbol\'s step', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const { strategy } = withDoge();
    const err = await strategy.execute(dogeOrder({ size: 0.5 })).catch((e) => e);
    expect(err).toBeInstanceOf(OrderNotSentError);
    expect(strategy.classifyError(err)).toBe('definitive');
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('refuses, sending nothing, when the symbol\'s rules cannot be loaded', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const { strategy } = make();
    strategy.rulesLoader = async () => { throw new OrderNotSentError('Could not load Binance\'s trading rules for DOGEUSDT; nothing was sent.'); };
    await expect(strategy.execute(dogeOrder())).rejects.toBeInstanceOf(OrderNotSentError);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('loads the rules from Binance once per symbol, then reuses them', async () => {
    const info = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'binance-exchangeinfo-DOGEUSDT.json'), 'utf8'));
    const fetchMock = jest.fn(async (url: string) =>
      String(url).includes('/exchangeInfo') ? resp(info) : resp({ orderId: 2, status: 'NEW', executedQty: '0' }),
    );
    global.fetch = fetchMock as never;
    const strategy = new BinanceExecutionStrategy({ broadcastOrder: jest.fn() } as never);
    strategy.configure(KEY, SECRET);
    await strategy.execute(dogeOrder());
    await strategy.execute(dogeOrder({ size: 200 }));
    const paths = fetchMock.mock.calls.map((c) => new URL(String(c[0])).pathname);
    expect(paths).toEqual(['/api/v3/exchangeInfo', '/api/v3/order', '/api/v3/order']);
    expect(String(fetchMock.mock.calls[0][0])).toContain('symbol=DOGEUSDT');
  });

  it('does not remember a failed lookup: the next order asks again', async () => {
    const info = JSON.parse(readFileSync(join(__dirname, '__fixtures__', 'binance-exchangeinfo-DOGEUSDT.json'), 'utf8'));
    let down = true;
    const fetchMock = jest.fn(async (url: string) => {
      if (String(url).includes('/exchangeInfo')) return down ? resp({}, 500) : resp(info);
      return resp({ orderId: 3, status: 'NEW', executedQty: '0' });
    });
    global.fetch = fetchMock as never;
    const strategy = new BinanceExecutionStrategy({ broadcastOrder: jest.fn() } as never);
    strategy.configure(KEY, SECRET);
    await expect(strategy.execute(dogeOrder())).rejects.toBeInstanceOf(OrderNotSentError);
    down = false;
    await expect(strategy.execute(dogeOrder())).resolves.toBeDefined();
  });
});
