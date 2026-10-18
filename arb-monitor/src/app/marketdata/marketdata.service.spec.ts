import { readFileSync } from 'fs';
import { join } from 'path';
import {
  MarketDataBusyError,
  MarketDataDisabledError,
  MarketDataService,
  MarketDataUnavailableError,
  type MarketDataOptions,
} from './marketdata.service';

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8'));

/** A fetch stub: answers by URL fragment, records every call, and can be told to fail. */
function stubFetch(routes: Record<string, unknown>) {
  const urls: string[] = [];
  const state = { fail: false, delayMs: 0 };
  const fn = jest.fn(async (url: string | URL | Request) => {
    const u = String(url);
    urls.push(u);
    if (state.delayMs) await new Promise((r) => setTimeout(r, state.delayMs));
    if (state.fail) return { ok: false, status: 500, json: async () => ({}) } as Response;
    const key = Object.keys(routes).find((k) => u.includes(k));
    if (!key) return { ok: false, status: 404, json: async () => ({}) } as Response;
    return { ok: true, status: 200, json: async () => routes[key] } as Response;
  });
  return { fetchFn: fn as unknown as typeof fetch, urls, state, fn };
}

const ROUTES = {
  'api.binance.com/api/v3/klines': fixture('binance-klines'),
  'api.binance.com/api/v3/depth': fixture('binance-depth'),
  'api.binance.com/api/v3/trades': fixture('binance-trades'),
  'api.mexc.com/api/v3/klines': fixture('mexc-klines'),
  'api.kucoin.com/api/v1/market/candles': fixture('kucoin-candles'),
};

function make(over: Partial<MarketDataOptions> = {}, routes: Record<string, unknown> = ROUTES) {
  const clock = { t: 1_791_624_000_000 };
  const net = stubFetch(routes);
  const svc = new MarketDataService({
    fetchFn: net.fetchFn,
    now: () => clock.t,
    enabled: true,
    callsPerSecond: 10,
    timeoutMs: 5_000,
    staleServeMs: 30_000,
    maxEntries: 300,
    ...over,
  });
  return { svc, clock, net };
}

const params = { exchange: 'binance' as const, symbol: 'ETHUSDT', interval: '15m' as const, limit: 3 };

describe('MarketDataService candles', () => {
  it('returns parsed candles with what was asked for, fresh', async () => {
    const { svc, net } = make();
    const s = await svc.candles(params);
    expect(s).toMatchObject({ exchange: 'binance', symbol: 'ETHUSDT', interval: '15m', stale: false, at: 1_791_624_000_000 });
    expect(s.candles).toHaveLength(3);
    expect(s.candles[0].t).toBe(1791621900000);
    expect(net.urls[0]).toBe('https://api.binance.com/api/v3/klines?symbol=ETHUSDT&interval=15m&limit=3');
  });

  it('uses the right exchange spelling (KuCoin: dash symbol, window from the clock)', async () => {
    const { svc, net } = make();
    const s = await svc.candles({ ...params, exchange: 'kucoin' });
    expect(s.candles).toHaveLength(3); // the fixture holds 4 rows; only the 3 asked for come back
    expect(net.urls[0]).toContain('symbol=ETH-USDT');
    expect(net.urls[0]).toContain('endAt=1791624000');
  });

  it('serves the latest candles from cache for a second, then asks the exchange again', async () => {
    const { svc, clock, net } = make();
    await svc.candles(params);
    clock.t += 900;
    await svc.candles(params);
    expect(net.fn).toHaveBeenCalledTimes(1);
    clock.t += 200; // 1.1 s after the first
    await svc.candles(params);
    expect(net.fn).toHaveBeenCalledTimes(2);
  });

  it('keeps older history for five minutes, because it does not change', async () => {
    const { svc, clock, net } = make();
    const older = { ...params, before: 1_791_000_000_000 };
    await svc.candles(older);
    clock.t += 299_000;
    await svc.candles(older);
    expect(net.fn).toHaveBeenCalledTimes(1);
    clock.t += 2_000;
    await svc.candles(older);
    expect(net.fn).toHaveBeenCalledTimes(2);
    expect(net.urls[0]).toContain('endTime=1790999999999');
  });

  it('treats a different timeframe, symbol, limit or exchange as a different request', async () => {
    const { svc, net } = make();
    await svc.candles(params);
    await svc.candles({ ...params, interval: '1h' });
    await svc.candles({ ...params, limit: 4 });
    await svc.candles({ ...params, exchange: 'mexc' });
    expect(net.fn).toHaveBeenCalledTimes(4);
  });

  it('shares one upstream call between requests that arrive together', async () => {
    const { svc, net } = make();
    net.state.delayMs = 20;
    const [a, b, c] = await Promise.all([svc.candles(params), svc.candles(params), svc.candles(params)]);
    expect(net.fn).toHaveBeenCalledTimes(1);
    expect(a.candles).toEqual(b.candles);
    expect(c.stale).toBe(false);
  });

  it('hands out copies, so one caller cannot change what another receives', async () => {
    const { svc } = make();
    const a = await svc.candles(params);
    a.candles.length = 0;
    const b = await svc.candles(params);
    expect(b.candles).toHaveLength(3);
  });
});

describe('MarketDataService gives back no more than was asked for', () => {
  const kucoinRoutes = {
    'api.kucoin.com/api/v1/market/candles': fixture('kucoin-candles'), // 4 rows
    'api.kucoin.com/api/v1/market/orderbook/level2_20': fixture('kucoin-depth'), // 6 levels a side
    'api.kucoin.com/api/v1/market/histories': fixture('kucoin-trades'), // 6 trades, no count parameter exists
  };

  it('keeps the most recent candles when the exchange sent more', async () => {
    const { svc } = make({}, kucoinRoutes);
    const s = await svc.candles({ ...params, exchange: 'kucoin', limit: 2 });
    expect(s.candles).toHaveLength(2);
    expect(s.candles[1].t).toBe(1791623700000); // the newest of the four
  });

  it('keeps the best levels of the book when the exchange sent more', async () => {
    const { svc } = make({}, kucoinRoutes);
    const d = await svc.depth({ exchange: 'kucoin', symbol: 'ETHUSDT', levels: 3 });
    expect(d.bids).toHaveLength(3);
    expect(d.asks).toHaveLength(3);
    expect(d.bids[0][0]).toBe(2496.63);
  });

  it('keeps the newest trades when the exchange has no count parameter', async () => {
    const { svc } = make({}, kucoinRoutes);
    const t = await svc.trades({ exchange: 'kucoin', symbol: 'ETHUSDT', limit: 2 });
    expect(t.trades).toHaveLength(2);
    const all = await svc.trades({ exchange: 'kucoin', symbol: 'ETHUSDT', limit: 100 });
    expect(t.trades).toEqual(all.trades.slice(0, 2));
  });
});

describe('MarketDataService depth and trades', () => {
  it('returns the order book and the recent trades, each cached briefly', async () => {
    const { svc, clock, net } = make();
    const d = await svc.depth({ exchange: 'binance', symbol: 'ETHUSDT', levels: 20 });
    expect(d.bids[0]).toEqual([2496.91, 47.2152]);
    expect(net.urls[0]).toContain('depth?symbol=ETHUSDT&limit=20');
    const t = await svc.trades({ exchange: 'binance', symbol: 'ETHUSDT', limit: 50 });
    expect(t.trades).toHaveLength(3);
    expect(t.trades[0].t).toBeGreaterThanOrEqual(t.trades[1].t);
    await svc.depth({ exchange: 'binance', symbol: 'ETHUSDT', levels: 20 });
    expect(net.fn).toHaveBeenCalledTimes(2); // depth came from cache
    clock.t += 1_100;
    await svc.depth({ exchange: 'binance', symbol: 'ETHUSDT', levels: 20 });
    expect(net.fn).toHaveBeenCalledTimes(3);
    await svc.trades({ exchange: 'binance', symbol: 'ETHUSDT', limit: 50 });
    expect(net.fn).toHaveBeenCalledTimes(3); // trades are cached 1.5 s: still fresh 1.1 s after they were fetched
    clock.t += 500;
    await svc.trades({ exchange: 'binance', symbol: 'ETHUSDT', limit: 50 });
    expect(net.fn).toHaveBeenCalledTimes(4); // 1.6 s: expired
  });

  it('reads past a fresh cache entry when asked for a fresh book, and refreshes the cache with it', async () => {
    const { svc, net } = make();
    const book = { exchange: 'binance' as const, symbol: 'ETHUSDT', levels: 20 };
    await svc.depth(book);
    expect(net.fn).toHaveBeenCalledTimes(1);
    await svc.depth(book);
    expect(net.fn).toHaveBeenCalledTimes(1); // an ordinary read is served from the cache
    const fresh = await svc.depth({ ...book, fresh: true });
    expect(net.fn).toHaveBeenCalledTimes(2); // a fresh read goes to the exchange although the cache is still valid
    expect(fresh.stale).toBe(false);
    await svc.depth(book);
    expect(net.fn).toHaveBeenCalledTimes(2); // and what it brought is now the cached copy
  });

  it('does not share a fresh read with a call that was already in the air, because that one started earlier', async () => {
    const { svc, net } = make();
    net.state.delayMs = 20;
    const book = { exchange: 'binance' as const, symbol: 'ETHUSDT', levels: 20 };
    await Promise.all([svc.depth(book), svc.depth({ ...book, fresh: true })]);
    expect(net.fn).toHaveBeenCalledTimes(2);
  });

  it('still serves a stale copy for a fresh read when the exchange fails, and marks it stale so the caller can refuse it', async () => {
    const { svc, clock, net } = make();
    const book = { exchange: 'binance' as const, symbol: 'ETHUSDT', levels: 20 };
    await svc.depth(book);
    clock.t += 2_000;
    net.state.fail = true;
    const served = await svc.depth({ ...book, fresh: true });
    expect(served.stale).toBe(true);
  });

  it('still counts a fresh read against the exchange budget: over it, the cached copy comes back marked stale', async () => {
    const { svc, net } = make({ callsPerSecond: 1 });
    const book = { exchange: 'binance' as const, symbol: 'ETHUSDT', levels: 20 };
    await svc.depth(book);
    const served = await svc.depth({ ...book, fresh: true }); // one call a second, and it was used
    expect(served.stale).toBe(true); // the caller can see this is not a fresh book and refuse it
    expect(net.fn).toHaveBeenCalledTimes(1);
  });
});

describe('MarketDataService when the exchange fails', () => {
  it('serves the last good copy, marked stale, while it is recent enough', async () => {
    const { svc, clock, net } = make();
    const first = await svc.candles(params);
    clock.t += 5_000;
    net.state.fail = true;
    const second = await svc.candles(params);
    expect(second.stale).toBe(true);
    expect(second.at).toBe(first.at);
    expect(second.candles).toEqual(first.candles);
  });

  it('stops serving a copy that is too old, and says which exchange failed', async () => {
    const { svc, clock, net } = make();
    await svc.candles(params);
    clock.t += 31_000;
    net.state.fail = true;
    await expect(svc.candles(params)).rejects.toBeInstanceOf(MarketDataUnavailableError);
    await expect(svc.candles(params)).rejects.toThrow('Binance: HTTP 500');
  });

  it('fails with a clear error when there is nothing cached to fall back on', async () => {
    const { svc, net } = make();
    net.state.fail = true;
    await expect(svc.depth({ exchange: 'mexc', symbol: 'ETHUSDT', levels: 20 })).rejects.toBeInstanceOf(MarketDataUnavailableError);
  });

  it('gives every caller that shared a failed call the same typed error, not a raw one', async () => {
    const { svc, net } = make();
    net.state.fail = true;
    net.state.delayMs = 20;
    const results = await Promise.allSettled([svc.candles(params), svc.candles(params), svc.candles(params)]);
    expect(net.fn).toHaveBeenCalledTimes(1);
    for (const r of results) {
      expect(r.status).toBe('rejected');
      expect((r as PromiseRejectedResult).reason).toBeInstanceOf(MarketDataUnavailableError);
    }
  });

  it('gives callers that shared a failed call the stale copy when there is one', async () => {
    const { svc, clock, net } = make();
    const first = await svc.candles(params);
    clock.t += 3_000;
    net.state.fail = true;
    net.state.delayMs = 20;
    const results = await Promise.all([svc.candles(params), svc.candles(params)]);
    for (const r of results) {
      expect(r.stale).toBe(true);
      expect(r.at).toBe(first.at);
    }
  });

  it('does not keep a failure: the next request tries the exchange again', async () => {
    const { svc, net } = make();
    net.state.fail = true;
    await expect(svc.candles(params)).rejects.toBeInstanceOf(MarketDataUnavailableError);
    net.state.fail = false;
    await expect(svc.candles(params)).resolves.toMatchObject({ stale: false });
  });
});

describe('MarketDataService protects the shared server', () => {
  it('refuses a new upstream call when an exchange has used its budget for the second, but only for that exchange', async () => {
    const { svc, clock } = make({ callsPerSecond: 2 });
    await svc.candles({ ...params, interval: '1m' });
    await svc.candles({ ...params, interval: '5m' });
    await expect(svc.candles({ ...params, interval: '30m' })).rejects.toBeInstanceOf(MarketDataBusyError);
    await expect(svc.candles({ ...params, exchange: 'mexc' })).resolves.toMatchObject({ exchange: 'mexc' });
    clock.t += 1_001;
    await expect(svc.candles({ ...params, interval: '30m' })).resolves.toMatchObject({ interval: '30m' });
  });

  it('serves a stale copy instead of refusing, when the budget is used up', async () => {
    const { svc, clock } = make({ callsPerSecond: 2 });
    const first = await svc.candles({ ...params, interval: '1m' });
    clock.t += 1_500; // the copy has expired but is recent
    await svc.candles({ ...params, interval: '5m' });
    await svc.candles({ ...params, interval: '15m' });
    const again = await svc.candles({ ...params, interval: '1m' });
    expect(again.stale).toBe(true);
    expect(again.at).toBe(first.at);
  });

  it('keeps at most the configured number of cached answers, dropping the oldest', async () => {
    const { svc, net } = make({ maxEntries: 2 });
    await svc.candles({ ...params, interval: '1m' });
    await svc.candles({ ...params, interval: '5m' });
    await svc.candles({ ...params, interval: '15m' });
    expect(net.fn).toHaveBeenCalledTimes(3);
    await svc.candles({ ...params, interval: '1m' }); // was evicted: asks again
    expect(net.fn).toHaveBeenCalledTimes(4);
  });

  it('answers nothing, and never calls an exchange, when switched off', async () => {
    const { svc, net } = make({ enabled: false });
    await expect(svc.candles(params)).rejects.toBeInstanceOf(MarketDataDisabledError);
    await expect(svc.depth({ exchange: 'binance', symbol: 'ETHUSDT', levels: 20 })).rejects.toBeInstanceOf(MarketDataDisabledError);
    expect(net.fn).not.toHaveBeenCalled();
  });
});
