import { parseSearchQuery, parseSymbolParams } from './query';

describe('parseSearchQuery', () => {
  it('uses binance, an empty search and 50 rows when nothing is given', () => {
    expect(parseSearchQuery({})).toEqual({ ok: true, value: { exchange: 'binance', q: '', limit: 50 } });
  });

  it('accepts a valid query and lowercases the exchange', () => {
    expect(parseSearchQuery({ exchange: 'OKX', q: ' eth-usdt ', limit: '20' })).toEqual({
      ok: true,
      value: { exchange: 'okx', q: 'eth-usdt', limit: 20 },
    });
  });

  it('accepts Bitget (an exchange that is traded and scanned but has no live feed in the Lead-Lag analysis)', () => {
    expect(parseSearchQuery({ exchange: 'bitget' })).toEqual({ ok: true, value: { exchange: 'bitget', q: '', limit: 50 } });
    expect(parseSymbolParams('bitget', 'ETHUSDT')).toEqual({ ok: true, value: { exchange: 'bitget', symbol: 'ETHUSDT' } });
  });

  it.each([
    [{ exchange: 'bybit' }, 'exchange'],
    [{ limit: '0' }, 'limit'],
    [{ limit: '201' }, 'limit'],
    [{ limit: 'abc' }, 'limit'],
    [{ limit: '1.5' }, 'limit'],
    [{ q: 'a'.repeat(21) }, 'q'],
    [{ q: 'eth;drop' }, 'q'],
    [{ q: ['eth', 'btc'] }, 'q'],
  ])('rejects %j and names the field %s', (input, field) => {
    const r = parseSearchQuery(input as Record<string, unknown>);
    expect(r.ok).toBe(false);
    if (r.ok === false) expect(r.message).toContain(field);
  });
});

describe('parseSymbolParams', () => {
  it('accepts an exchange and a USDT symbol, normalising case', () => {
    expect(parseSymbolParams('KuCoin', 'ethusdt')).toEqual({ ok: true, value: { exchange: 'kucoin', symbol: 'ETHUSDT' } });
  });

  it.each([
    ['foo', 'ETHUSDT'],
    ['binance', 'ETH/USDT'],
    ['binance', 'ETHBTC'],
    ['binance', 'USDT'],
    ['binance', ''],
  ])('rejects %s / %s', (exchange, symbol) => {
    expect(parseSymbolParams(exchange, symbol).ok).toBe(false);
  });
});
