import { parseCandlesQuery, parseDepthQuery, parseTradesQuery } from './query';

describe('parseCandlesQuery', () => {
  it('needs a symbol and fills in the rest', () => {
    expect(parseCandlesQuery({ symbol: 'ethusdt' })).toEqual({
      ok: true,
      value: { exchange: 'binance', symbol: 'ETHUSDT', interval: '15m', limit: 300, before: undefined },
    });
  });

  it('accepts a full query', () => {
    expect(parseCandlesQuery({ exchange: 'KuCoin', symbol: 'SOLUSDT', interval: '4h', limit: '1000', before: '1700000000000' })).toEqual({
      ok: true,
      value: { exchange: 'kucoin', symbol: 'SOLUSDT', interval: '4h', limit: 1000, before: 1_700_000_000_000 },
    });
  });

  it.each([
    [{}, 'symbol'],
    [{ symbol: 'ETH/USDT' }, 'symbol'],
    [{ symbol: 'ETHBTC' }, 'symbol'],
    [{ symbol: ['ETHUSDT', 'BTCUSDT'] }, 'symbol'],
    [{ symbol: 'ETHUSDT', exchange: 'bybit' }, 'exchange'],
    [{ symbol: 'ETHUSDT', interval: '2m' }, 'interval'],
    [{ symbol: 'ETHUSDT', interval: '1M' }, 'interval'],
    [{ symbol: 'ETHUSDT', limit: '0' }, 'limit'],
    [{ symbol: 'ETHUSDT', limit: '1501' }, 'limit'],
    [{ symbol: 'ETHUSDT', limit: '2.5' }, 'limit'],
    [{ symbol: 'ETHUSDT', limit: 'many' }, 'limit'],
    [{ symbol: 'ETHUSDT', before: '-5' }, 'before'],
    [{ symbol: 'ETHUSDT', before: 'yesterday' }, 'before'],
    [{ symbol: 'ETHUSDT', before: '9999999999999999' }, 'before'],
  ])('rejects %j and names %s', (query, field) => {
    const r = parseCandlesQuery(query as Record<string, unknown>);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.message).toContain(field);
  });
});

describe('parseDepthQuery', () => {
  it('defaults to 20 levels on Binance and bounds the count', () => {
    expect(parseDepthQuery({ symbol: 'ETHUSDT' })).toEqual({ ok: true, value: { exchange: 'binance', symbol: 'ETHUSDT', levels: 20 } });
    expect(parseDepthQuery({ symbol: 'ETHUSDT', levels: '50' }).ok).toBe(true);
    expect(parseDepthQuery({ symbol: 'ETHUSDT', levels: '51' }).ok).toBe(false);
    expect(parseDepthQuery({ symbol: 'ETHUSDT', levels: '0' }).ok).toBe(false);
    expect(parseDepthQuery({}).ok).toBe(false);
  });
});

describe('parseTradesQuery', () => {
  it('defaults to 50 trades and bounds the count', () => {
    expect(parseTradesQuery({ symbol: 'ETHUSDT', exchange: 'mexc' })).toEqual({ ok: true, value: { exchange: 'mexc', symbol: 'ETHUSDT', limit: 50 } });
    expect(parseTradesQuery({ symbol: 'ETHUSDT', exchange: 'bitget' })).toEqual({ ok: true, value: { exchange: 'bitget', symbol: 'ETHUSDT', limit: 50 } });
    expect(parseTradesQuery({ symbol: 'ETHUSDT', limit: '100' }).ok).toBe(true);
    expect(parseTradesQuery({ symbol: 'ETHUSDT', limit: '101' }).ok).toBe(false);
    expect(parseTradesQuery({ symbol: 'bad' }).ok).toBe(false);
  });
});
