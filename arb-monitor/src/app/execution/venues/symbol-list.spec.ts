import { MAX_SYMBOLS_PER_LISTING, isPlainSymbol, symbolsToQuery } from './symbol-list';

describe('isPlainSymbol', () => {
  it.each(['BTCUSDT', 'ETHUSDT', '1000SATSUSDT', 'SOLUSDT'])('accepts %s', (s) => expect(isPlainSymbol(s)).toBe(true));
  it.each(['', 'btcusdt', 'ETH/USDT', 'ETH-USDT', 'BTC', 'A'.repeat(21), 'ETH USDT'])('rejects %p', (s) =>
    expect(isPlainSymbol(s)).toBe(false),
  );
});

describe('symbolsToQuery', () => {
  it('falls back to the default symbol when none are given', () => {
    expect(symbolsToQuery(undefined, 'BTCUSDT')).toEqual(['BTCUSDT']);
    expect(symbolsToQuery([], 'BTCUSDT')).toEqual(['BTCUSDT']);
  });

  it('keeps the given symbols in order, without duplicates', () => {
    expect(symbolsToQuery(['ETHUSDT', 'SOLUSDT', 'ETHUSDT'], 'BTCUSDT')).toEqual(['ETHUSDT', 'SOLUSDT']);
  });

  it('drops anything that is not a plain symbol rather than sending it', () => {
    expect(symbolsToQuery(['ETHUSDT', 'eth/usdt', ''], 'BTCUSDT')).toEqual(['ETHUSDT']);
  });

  it('falls back to the default when every given symbol is unusable', () => {
    expect(symbolsToQuery(['eth/usdt'], 'BTCUSDT')).toEqual(['BTCUSDT']);
  });

  it('asks about at most 20 symbols', () => {
    const many = Array.from({ length: 30 }, (_, i) => `A${String(i).padStart(2, '0')}XYUSDT`);
    expect(MAX_SYMBOLS_PER_LISTING).toBe(20);
    expect(symbolsToQuery(many, 'BTCUSDT')).toHaveLength(20);
  });
});
