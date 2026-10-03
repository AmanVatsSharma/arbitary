import { OrderRequestError, parseOrderRequest } from './order-request';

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
    expect(parseOrderRequest(ok as never)).toEqual({ symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 });
  });

  it('parses a valid limit order and keeps its price', () => {
    expect(parseOrderRequest({ ...ok, type: 'limit', price: 60000 } as never)).toEqual({
      symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.002, price: 60000,
    });
  });

  it('accepts a missing exchange but defaults the type to limit (and then needs a price)', () => {
    expect(codeOf({ symbol: 'BTCUSDT', side: 'buy', size: 1 })).toBe('price_invalid');
  });

  it.each(['okx', 'kucoin', 'mexc', 'binance→okx'])('rejects exchange %s', (exchange) => {
    expect(codeOf({ ...ok, exchange })).toBe('exchange_not_supported');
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
