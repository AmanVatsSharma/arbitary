import { readFileSync } from 'fs';
import { join } from 'path';
import { createSources } from './sources';
import type { InstrumentSource } from './types';

const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, '__fixtures__', `${name}.json`), 'utf8'));

/** A fetch stub that answers every URL with the same JSON and records what was asked. */
function stubFetch(body: unknown, status = 200) {
  const urls: string[] = [];
  const fn = jest.fn(async (url: string | URL | Request) => {
    urls.push(String(url));
    return { ok: status >= 200 && status < 300, status, json: async () => body } as Response;
  });
  return { fetchFn: fn as unknown as typeof fetch, urls };
}

const pick = (sources: InstrumentSource[], exchange: string): InstrumentSource => {
  const s = sources.find((x) => x.exchange === exchange);
  if (!s) throw new Error(`no source for ${exchange}`);
  return s;
};

describe('createSources', () => {
  it('has one source per exchange', () => {
    const { fetchFn } = stubFetch({});
    expect(createSources(fetchFn).map((s) => s.exchange).sort()).toEqual(['binance', 'bitget', 'kucoin', 'mexc', 'okx']);
  });

  it('Binance asks for the spot-only trading catalog, the book ticker and the 24h ticker', async () => {
    const { fetchFn, urls } = stubFetch({});
    const s = pick(createSources(fetchFn), 'binance');
    await s.fetchCatalog();
    await s.fetchPrices();
    await s.fetchVolumes?.();
    expect(urls).toEqual([
      'https://api.binance.com/api/v3/exchangeInfo?symbolStatus=TRADING&permissions=SPOT&showPermissionSets=false',
      'https://api.binance.com/api/v3/ticker/bookTicker',
      'https://api.binance.com/api/v3/ticker/24hr',
    ]);
  });

  it('MEXC asks for exchangeInfo, the book ticker and the 24h ticker', async () => {
    const { fetchFn, urls } = stubFetch({});
    const s = pick(createSources(fetchFn), 'mexc');
    await s.fetchCatalog();
    await s.fetchPrices();
    await s.fetchVolumes?.();
    expect(urls).toEqual([
      'https://api.mexc.com/api/v3/exchangeInfo',
      'https://api.mexc.com/api/v3/ticker/bookTicker',
      'https://api.mexc.com/api/v3/ticker/24hr',
    ]);
  });

  it('Bitget asks for its symbols list and its one bulk tickers call, which carries the volume too', async () => {
    const { fetchFn, urls } = stubFetch({});
    const sources = createSources(fetchFn);
    const s = pick(sources, 'bitget');
    expect(s.fetchVolumes).toBeUndefined();
    await s.fetchCatalog();
    await s.fetchPrices();
    expect(urls).toEqual([
      'https://api.bitget.com/api/v2/spot/public/symbols',
      'https://api.bitget.com/api/v2/spot/market/tickers',
    ]);
  });

  it('KuCoin and OKX get volume from the price call, so they have no separate volume fetch', async () => {
    const { fetchFn, urls } = stubFetch({});
    const sources = createSources(fetchFn);
    expect(pick(sources, 'kucoin').fetchVolumes).toBeUndefined();
    expect(pick(sources, 'okx').fetchVolumes).toBeUndefined();
    await pick(sources, 'kucoin').fetchCatalog();
    await pick(sources, 'kucoin').fetchPrices();
    await pick(sources, 'okx').fetchCatalog();
    await pick(sources, 'okx').fetchPrices();
    expect(urls).toEqual([
      'https://api.kucoin.com/api/v2/symbols',
      'https://api.kucoin.com/api/v1/market/allTickers',
      'https://www.okx.com/api/v5/public/instruments?instType=SPOT',
      'https://www.okx.com/api/v5/market/tickers?instType=SPOT',
    ]);
  });

  it('runs the response through the exchange parser', async () => {
    const { fetchFn } = stubFetch(fixture('binance-book'));
    const rows = await pick(createSources(fetchFn), 'binance').fetchPrices();
    expect(rows.map((r) => r.symbol)).toEqual(['ETHUSDT', 'BTCUSDT', 'SOLUSDT']);
  });

  it('fails with the exchange name and status when the exchange answers with an error', async () => {
    const { fetchFn } = stubFetch({ code: -1003 }, 429);
    await expect(pick(createSources(fetchFn), 'binance').fetchPrices()).rejects.toThrow('Binance: HTTP 429');
    await expect(pick(createSources(fetchFn), 'kucoin').fetchPrices()).rejects.toThrow('KuCoin: HTTP 429');
  });

  it('names the exchange when the network itself fails', async () => {
    const fetchFn = (jest.fn(async () => { throw new Error('getaddrinfo ENOTFOUND'); }) as unknown) as typeof fetch;
    await expect(pick(createSources(fetchFn), 'mexc').fetchPrices()).rejects.toThrow('MEXC: getaddrinfo ENOTFOUND');
  });

  it('gives up on a call that never answers', async () => {
    const hang = (jest.fn((_url: unknown, init?: RequestInit) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('This operation was aborted')));
      })) as unknown) as typeof fetch;
    const s = pick(createSources(hang, { catalogMs: 30, callMs: 30 }), 'okx');
    await expect(s.fetchPrices()).rejects.toThrow('OKX: timed out after 30 ms');
  });

  it('allows the catalog call longer than a price call', async () => {
    // Answers after 60 ms, but like a real fetch it rejects as soon as its signal aborts.
    const slow = (jest.fn((_url: unknown, init?: RequestInit) =>
      new Promise((resolve, reject) => {
        const answer = setTimeout(() => resolve({ ok: true, status: 200, json: async () => ({ symbols: [] }) } as Response), 60);
        init?.signal?.addEventListener('abort', () => {
          clearTimeout(answer);
          reject(new Error('This operation was aborted'));
        });
      })) as unknown) as typeof fetch;
    const s = pick(createSources(slow, { catalogMs: 400, callMs: 20 }), 'binance');
    await expect(s.fetchCatalog()).resolves.toEqual([]);
    await expect(s.fetchPrices()).rejects.toThrow('timed out');
  });
});
