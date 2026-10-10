import { OrderRequestError, parseOrderRequest, parseSymbolOnly } from './order-request';

const ok = { exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 };
const codeOf = (input: Record<string, unknown>) => {
  try {
    parseOrderRequest(input as never);
  } catch (e) {
    return (e as OrderRequestError).code;
  }
  return 'none';
};

describe('parseOrderRequest', () => {
  it('parses a valid market order', () => {
    expect(parseOrderRequest(ok as never)).toEqual({ exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 });
  });

  it('parses a valid limit order and keeps its price', () => {
    expect(parseOrderRequest({ ...ok, type: 'limit', price: 60000 } as never)).toEqual({
      exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.002, price: 60000,
    });
  });

  it('accepts a missing exchange but defaults the type to limit (and then needs a price)', () => {
    expect(codeOf({ symbol: 'BTCUSDT', side: 'buy', size: 1 })).toBe('price_invalid');
  });

  it('defaults a missing exchange to binance', () => {
    expect(parseOrderRequest({ symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 1 } as never).exchange).toBe('binance');
    expect(parseOrderRequest({ ...ok, exchange: null } as never).exchange).toBe('binance');
  });

  it.each(['binance', 'okx', 'kucoin', 'mexc'])('accepts exchange %s', (exchange) => {
    expect(parseOrderRequest({ ...ok, exchange } as never).exchange).toBe(exchange);
  });

  it.each(['coinbase', 'binance-okx', 'OKX', '', 7])('rejects the unknown exchange %p', (exchange) => {
    expect(codeOf({ ...ok, exchange })).toBe('exchange_not_supported');
  });

  it.each(['okx', 'kucoin'])('needs a USDT-quoted symbol on %s', (exchange) => {
    expect(codeOf({ ...ok, exchange, symbol: 'BTCUSDT' })).toBe('none');
    expect(codeOf({ ...ok, exchange, symbol: 'BTCUSDC' })).toBe('symbol_unsupported');
    expect(codeOf({ ...ok, exchange, symbol: 'USDT' })).toBe('symbol_invalid');
  });

  it('allows any valid symbol on binance and mexc (the allowlist in Settings still applies)', () => {
    expect(codeOf({ ...ok, exchange: 'binance', symbol: 'BTCUSDC' })).toBe('none');
    expect(codeOf({ ...ok, exchange: 'mexc', symbol: 'BTCUSDC' })).toBe('none');
  });

  it('requires an explicit symbol', () => {
    expect(codeOf({ ...ok, symbol: undefined })).toBe('symbol_required');
    expect(codeOf({ ...ok, symbol: '' })).toBe('symbol_required');
  });

  it.each(['btcusdt', 'BTC/USDT', 'BTC USDT', 'BTC', 'A'.repeat(21)])('rejects symbol %p', (symbol) => {
    expect(codeOf({ ...ok, symbol })).toBe('symbol_invalid');
  });

  it('validates side, type and size', () => {
    expect(codeOf({ ...ok, side: 'hold' })).toBe('side_invalid');
    expect(codeOf({ ...ok, type: 'stop' })).toBe('type_invalid');
    expect(codeOf({ ...ok, size: 0 })).toBe('size_invalid');
    expect(codeOf({ ...ok, size: '1' })).toBe('size_invalid');
    expect(codeOf({ ...ok, size: NaN })).toBe('size_invalid');
  });

  it('requires a positive price for limit orders', () => {
    expect(codeOf({ ...ok, type: 'limit' })).toBe('price_invalid');
    expect(codeOf({ ...ok, type: 'limit', price: -1 })).toBe('price_invalid');
  });
});

describe('parseSymbolOnly', () => {
  it('accepts a plain symbol on any exchange', () => {
    expect(parseSymbolOnly('binance', 'ETHUSDT')).toBe('ETHUSDT');
    expect(parseSymbolOnly('mexc', 'SOLUSDT')).toBe('SOLUSDT');
    expect(parseSymbolOnly('okx', '1000SATSUSDT')).toBe('1000SATSUSDT');
  });

  it.each([undefined, null, 42, '', 'eth/usdt', 'ETH-USDT', 'btc', 'A'.repeat(21)])('rejects %p as symbol_invalid', (value) => {
    expect(() => parseSymbolOnly('binance', value)).toThrow(OrderRequestError);
    try {
      parseSymbolOnly('binance', value);
    } catch (e) {
      expect((e as OrderRequestError).code).toBe('symbol_invalid');
    }
  });

  it('rejects a symbol that is not USDT-quoted on OKX and KuCoin, as symbol_unsupported', () => {
    for (const exchange of ['okx', 'kucoin'] as const) {
      try {
        parseSymbolOnly(exchange, 'ETHBTC');
        throw new Error('should have thrown');
      } catch (e) {
        expect((e as OrderRequestError).code).toBe('symbol_unsupported');
      }
    }
    expect(parseSymbolOnly('binance', 'ETHBTC')).toBe('ETHBTC');
  });
});
