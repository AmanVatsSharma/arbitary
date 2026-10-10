import { Logger } from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { InstrumentsService, InstrumentsOptions } from './instruments.service';
import type { CatalogEntry, InstrumentSource, PriceRow } from './types';

// The failure-path tests make the service log warnings on purpose; keep the test output clean.
beforeAll(() => Logger.overrideLogger(false));

const CAT: CatalogEntry[] = [
  { symbol: 'ETHUSDT', base: 'ETH' },
  { symbol: 'BTCUSDT', base: 'BTC' },
  { symbol: 'SOLUSDT', base: 'SOL' },
  { symbol: 'ETHFIUSDT', base: 'ETHFI' },
];
const PRICES: PriceRow[] = [
  { symbol: 'ETHUSDT', bid: 2500, ask: 2501 },
  { symbol: 'BTCUSDT', bid: 68000, ask: 68001 },
  { symbol: 'SOLUSDT', bid: 150, ask: 150.5 },
];

function source(exchange: ExchangeType, over: Partial<InstrumentSource> = {}): InstrumentSource {
  return {
    exchange,
    fetchCatalog: jest.fn(async () => CAT),
    fetchPrices: jest.fn(async () => PRICES),
    ...over,
  };
}

function make(sources: InstrumentSource[], over: Partial<InstrumentsOptions> = {}) {
  const clock = { t: 1_000_000 };
  const svc = new InstrumentsService({
    sources,
    now: () => clock.t,
    enabled: true,
    priceIntervalMs: 3_000,
    volumeIntervalMs: 30_000,
    catalogIntervalMs: 1_800_000,
    ...over,
  });
  return { svc, clock };
}

async function loaded(sources: InstrumentSource[], over: Partial<InstrumentsOptions> = {}) {
  const made = make(sources, over);
  await made.svc.refreshCatalog();
  await made.svc.refreshPrices();
  await made.svc.refreshVolumes();
  return made;
}

describe('InstrumentsService lookups', () => {
  it('returns the symbol with its price, spread and age once catalog and prices have loaded', async () => {
    const { svc, clock } = await loaded([source('binance')]);
    clock.t += 1_500;
    const eth = svc.get('binance', 'ETHUSDT');
    expect(eth).toMatchObject({ exchange: 'binance', symbol: 'ETHUSDT', base: 'ETH', quote: 'USDT', bid: 2500, ask: 2501, ageMs: 1_500, volume24hUsd: null });
    expect(eth?.spreadBps).toBeCloseTo((1 / 2500.5) * 10_000, 3);
  });

  it('returns null for an unknown exchange and for a symbol the catalog does not list', async () => {
    const { svc } = await loaded([source('binance', { fetchPrices: jest.fn(async () => [...PRICES, { symbol: 'ZZZUSDT', bid: 1, ask: 2 }]) })]);
    expect(svc.get('okx', 'ETHUSDT')).toBeNull();
    expect(svc.get('binance', 'ZZZUSDT')).toBeNull(); // priced but not in the catalog
    expect(svc.get('binance', 'NOPEUSDT')).toBeNull();
  });

  it('shows a listed symbol that has no price yet with null price fields', async () => {
    const { svc } = await loaded([source('binance')]);
    expect(svc.get('binance', 'ETHFIUSDT')).toMatchObject({ bid: null, ask: null, spreadBps: null, ageMs: null });
  });

  it('is not listed until the first catalog has loaded', async () => {
    const { svc } = make([source('binance')]);
    expect(svc.listed('binance', 'ETHUSDT')).toBe(false);
    await svc.refreshCatalog();
    expect(svc.listed('binance', 'ETHUSDT')).toBe(true);
    expect(svc.listed('binance', 'NOPEUSDT')).toBe(false);
    expect(svc.listed('okx', 'ETHUSDT')).toBe(false);
  });

  it('says whether an exchange has a catalog yet, so "not loaded" can be told apart from "not listed"', async () => {
    const { svc } = make([source('binance'), source('okx')]);
    expect(svc.catalogReady('binance')).toBe(false);
    await svc.refreshCatalog();
    expect(svc.catalogReady('binance')).toBe(true);
    expect(svc.catalogReady('mexc')).toBe(false); // an exchange the service does not have
  });

  it('stops listing a symbol that leaves the catalog', async () => {
    let list = CAT;
    const { svc } = await loaded([source('binance', { fetchCatalog: jest.fn(async () => list) })]);
    expect(svc.listed('binance', 'SOLUSDT')).toBe(true);
    list = CAT.filter((c) => c.symbol !== 'SOLUSDT');
    await svc.refreshCatalog();
    expect(svc.listed('binance', 'SOLUSDT')).toBe(false);
    expect(svc.search({ exchange: 'binance', q: 'sol', limit: 10 })).toEqual([]);
  });
});

describe('InstrumentsService all (what the arbitrage scanner reads)', () => {
  it('returns every listed symbol of an exchange with its price and age, not just the first page of a search', async () => {
    const { svc, clock } = await loaded([source('binance')]);
    clock.t += 700;
    const all = svc.all('binance');
    expect(all.map((i) => i.symbol).sort()).toEqual(['BTCUSDT', 'ETHFIUSDT', 'ETHUSDT', 'SOLUSDT']);
    expect(all.find((i) => i.symbol === 'ETHUSDT')).toMatchObject({ bid: 2500, ask: 2501, ageMs: 700 });
    expect(all.find((i) => i.symbol === 'ETHFIUSDT')).toMatchObject({ bid: null, ask: null, ageMs: null }); // listed, no price yet
  });

  it('is empty before the catalog has loaded, for an unknown exchange, and when the service is switched off', async () => {
    const { svc } = make([source('binance')]);
    expect(svc.all('binance')).toEqual([]);
    expect((await loaded([source('binance')])).svc.all('okx')).toEqual([]);
    const off = await loaded([source('binance')], { enabled: false });
    expect(off.svc.all('binance')).toEqual([]);
  });
});

describe('InstrumentsService search', () => {
  const withVolumes = () =>
    source('binance', {
      fetchVolumes: jest.fn(async () => new Map([['BTCUSDT', 900], ['ETHUSDT', 500], ['SOLUSDT', 700]])),
    });

  it('ranks by 24h volume, volume-less symbols last and alphabetical among themselves', async () => {
    const { svc } = await loaded([withVolumes()]);
    expect(svc.search({ exchange: 'binance', q: '', limit: 10 }).map((r) => r.symbol)).toEqual(['BTCUSDT', 'SOLUSDT', 'ETHUSDT', 'ETHFIUSDT']);
  });

  it('matches symbol or base prefix, case-insensitively, ignoring separators', async () => {
    const { svc } = await loaded([withVolumes()]);
    expect(svc.search({ exchange: 'binance', q: 'eth', limit: 10 }).map((r) => r.symbol)).toEqual(['ETHUSDT', 'ETHFIUSDT']);
    expect(svc.search({ exchange: 'binance', q: 'ETH-USDT', limit: 10 }).map((r) => r.symbol)).toEqual(['ETHUSDT']);
    expect(svc.search({ exchange: 'binance', q: 'so', limit: 10 }).map((r) => r.symbol)).toEqual(['SOLUSDT']);
    expect(svc.search({ exchange: 'binance', q: 'zzz', limit: 10 })).toEqual([]);
  });

  it('reports how many symbols matched in total, not just how many were returned', async () => {
    const { svc } = await loaded([withVolumes()]);
    const page = svc.searchPage({ exchange: 'binance', q: 'eth', limit: 1 });
    expect(page.items.map((r) => r.symbol)).toEqual(['ETHUSDT']);
    expect(page.total).toBe(2);
    expect(svc.searchPage({ exchange: 'okx', q: '', limit: 10 })).toEqual({ items: [], total: 0 });
  });

  it('clamps the limit to 1..200 and returns nothing for an exchange it does not have', async () => {
    const { svc } = await loaded([withVolumes()]);
    expect(svc.search({ exchange: 'binance', q: '', limit: 0 })).toHaveLength(1);
    expect(svc.search({ exchange: 'binance', q: '', limit: 99999 })).toHaveLength(4);
    expect(svc.search({ exchange: 'okx', q: '', limit: 10 })).toEqual([]);
  });
});

describe('InstrumentsService reference quote (what the guardrail trusts)', () => {
  it('gives the quote while fresh and null once older than the limit', async () => {
    const { svc, clock } = await loaded([source('binance')]);
    clock.t += 9_900;
    expect(svc.referenceQuote('binance', 'ETHUSDT', 10_000)).toEqual({ bid: 2500, ask: 2501 });
    clock.t += 200; // now 10.1 s old
    expect(svc.referenceQuote('binance', 'ETHUSDT', 10_000)).toBeNull();
  });

  it('is null for an unlisted symbol, a symbol with no price and an unknown exchange', async () => {
    const { svc } = await loaded([source('binance', { fetchPrices: jest.fn(async () => [...PRICES, { symbol: 'ZZZUSDT', bid: 1, ask: 2 }]) })]);
    expect(svc.referenceQuote('binance', 'ZZZUSDT', 10_000)).toBeNull();
    expect(svc.referenceQuote('binance', 'ETHFIUSDT', 10_000)).toBeNull();
    expect(svc.referenceQuote('okx', 'ETHUSDT', 10_000)).toBeNull();
  });

  it('is null before the catalog has loaded, even when prices have', async () => {
    const { svc } = make([source('binance')]);
    await svc.refreshPrices();
    expect(svc.referenceQuote('binance', 'ETHUSDT', 10_000)).toBeNull();
  });
});

describe('InstrumentsService failure handling', () => {
  it('lets one exchange fail without stopping the others, and records the error', async () => {
    const broken = source('binance', { fetchPrices: jest.fn(async () => { throw new Error('Binance: HTTP 429'); }) });
    const { svc } = await loaded([broken, source('mexc')]);
    expect(svc.get('mexc', 'ETHUSDT')?.bid).toBe(2500);
    expect(svc.get('binance', 'ETHUSDT')?.bid).toBeNull();
    const status = svc.status();
    expect(status.find((s) => s.exchange === 'binance')?.lastError).toBe('Binance: HTTP 429');
    expect(status.find((s) => s.exchange === 'mexc')?.lastError).toBeNull();
  });

  it('keeps the last good prices when a refresh fails, and they stop being trusted as they age', async () => {
    let fail = false;
    const flaky = source('binance', { fetchPrices: jest.fn(async () => { if (fail) throw new Error('boom'); return PRICES; }) });
    const { svc, clock } = await loaded([flaky]);
    fail = true;
    clock.t += 4_000;
    await svc.refreshPrices();
    expect(svc.get('binance', 'ETHUSDT')?.bid).toBe(2500);
    expect(svc.referenceQuote('binance', 'ETHUSDT', 10_000)).not.toBeNull();
    clock.t += 7_000;
    expect(svc.referenceQuote('binance', 'ETHUSDT', 10_000)).toBeNull();
  });

  it('logs a repeated failure once, not on every poll, and logs again after a recovery', async () => {
    const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);
    try {
      let fail = true;
      const flaky = source('binance', { fetchPrices: jest.fn(async () => { if (fail) throw new Error('boom'); return PRICES; }) });
      const { svc } = make([flaky]);
      await svc.refreshPrices();
      await svc.refreshPrices();
      await svc.refreshPrices();
      expect(warn).toHaveBeenCalledTimes(1);
      fail = false;
      await svc.refreshPrices();
      fail = true;
      await svc.refreshPrices();
      expect(warn).toHaveBeenCalledTimes(2);
    } finally {
      warn.mockRestore();
    }
  });

  it('clears the error after a refresh succeeds', async () => {
    let fail = true;
    const flaky = source('binance', { fetchPrices: jest.fn(async () => { if (fail) throw new Error('boom'); return PRICES; }) });
    const { svc } = await loaded([flaky]);
    expect(svc.status()[0].lastError).toBe('boom');
    fail = false;
    await svc.refreshPrices();
    expect(svc.status()[0].lastError).toBeNull();
  });

  it('keeps the previous catalog when a catalog refresh fails', async () => {
    let fail = false;
    const flaky = source('binance', { fetchCatalog: jest.fn(async () => { if (fail) throw new Error('slow'); return CAT; }) });
    const { svc } = await loaded([flaky]);
    fail = true;
    await svc.refreshCatalog();
    expect(svc.listed('binance', 'ETHUSDT')).toBe(true);
    expect(svc.status()[0].catalogSize).toBe(4);
    expect(svc.status()[0].lastError).toBe('slow');
  });

  it('does not stack calls: overlapping refreshes hit the exchange once', async () => {
    let release: () => void = () => undefined;
    const gate = new Promise<void>((r) => { release = r; });
    const slow = source('binance', { fetchPrices: jest.fn(async () => { await gate; return PRICES; }) });
    const { svc } = make([slow]);
    const a = svc.refreshPrices();
    const b = svc.refreshPrices();
    release();
    await Promise.all([a, b]);
    expect(slow.fetchPrices).toHaveBeenCalledTimes(1);
  });
});

describe('InstrumentsService volume and liquidity', () => {
  it('joins separately fetched volumes by symbol', async () => {
    const s = source('binance', { fetchVolumes: jest.fn(async () => new Map([['ETHUSDT', 123456]])) });
    const { svc } = await loaded([s]);
    expect(svc.get('binance', 'ETHUSDT')?.volume24hUsd).toBe(123456);
    expect(svc.get('binance', 'SOLUSDT')?.volume24hUsd).toBeNull();
  });

  it('uses the volume carried in the price rows when the source has no separate volume call', async () => {
    const s = source('kucoin', { fetchPrices: jest.fn(async () => [{ symbol: 'ETHUSDT', bid: 2500, ask: 2501, volume24hUsd: 777 }]) });
    const { svc } = await loaded([s]);
    expect(svc.get('kucoin', 'ETHUSDT')?.volume24hUsd).toBe(777);
  });

  it('reports spread and volume for the guardrail, with null for unknown parts', async () => {
    const s = source('binance', { fetchVolumes: jest.fn(async () => new Map([['ETHUSDT', 5000000]])) });
    const { svc } = await loaded([s]);
    expect(svc.liquidity('binance', 'ETHUSDT')).toEqual({ spreadBps: expect.closeTo(3.998, 2), volume24hUsd: 5000000 });
    expect(svc.liquidity('binance', 'SOLUSDT')).toEqual({ spreadBps: expect.any(Number), volume24hUsd: null });
    expect(svc.liquidity('binance', 'ETHFIUSDT')).toBeNull(); // listed but never priced
    expect(svc.liquidity('binance', 'NOPEUSDT')).toBeNull();
  });
});

describe('InstrumentsService status and lifecycle', () => {
  it('reports each exchange with catalog size and timestamps', async () => {
    const { svc } = await loaded([source('binance'), source('okx')]);
    const s = svc.status();
    expect(s.map((x) => x.exchange).sort()).toEqual(['binance', 'okx']);
    expect(s[0]).toMatchObject({ catalogSize: 4, lastError: null });
    expect(typeof s[0].lastCatalogAt).toBe('string');
    expect(typeof s[0].lastPriceAt).toBe('string');
  });

  it('does nothing and answers nothing when switched off', async () => {
    const s = source('binance');
    const { svc } = make([s], { enabled: false });
    svc.onModuleInit();
    expect(s.fetchCatalog).not.toHaveBeenCalled();
    expect(svc.get('binance', 'ETHUSDT')).toBeNull();
    expect(svc.listed('binance', 'ETHUSDT')).toBe(false);
    expect(svc.search({ exchange: 'binance', q: '', limit: 10 })).toEqual([]);
    svc.onModuleDestroy();
  });

  describe('timers', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('loads at boot, refreshes prices on its interval and stops on destroy', async () => {
      const s = source('binance');
      const { svc } = make([s]);
      svc.onModuleInit();
      await jest.advanceTimersByTimeAsync(0);
      expect(s.fetchCatalog).toHaveBeenCalledTimes(1);
      expect(s.fetchPrices).toHaveBeenCalledTimes(1);
      await jest.advanceTimersByTimeAsync(3_000);
      expect(s.fetchPrices).toHaveBeenCalledTimes(2);
      svc.onModuleDestroy();
      await jest.advanceTimersByTimeAsync(9_000);
      expect(s.fetchPrices).toHaveBeenCalledTimes(2);
    });
  });
});
