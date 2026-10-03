import { DEFAULT_LIMITS, LimitsValidationError, parseLimits } from './limits';

describe('limits', () => {
  it('defaults are BTCUSDT, $250 per order, $1000 per day', () => {
    expect(DEFAULT_LIMITS).toEqual({ symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 });
  });

  it('accepts valid limits and normalises symbols (trim, uppercase, dedupe)', () => {
    expect(
      parseLimits({ symbols: [' btcusdt ', 'ETHUSDT', 'BTCUSDT'], maxOrderUsd: 100, maxDailyUsd: 500 }),
    ).toEqual({ symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 100, maxDailyUsd: 500 });
  });

  it.each([
    ['not an object', 'nope'],
    ['null', null],
    ['no symbols', { symbols: [], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['symbols not an array', { symbols: 'BTCUSDT', maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['non-USDT symbol', { symbols: ['BTCEUR'], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['symbol with a slash', { symbols: ['BTC/USDT'], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['non-string symbol', { symbols: [42], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['zero order cap', { symbols: ['BTCUSDT'], maxOrderUsd: 0, maxDailyUsd: 1 }],
    ['negative order cap', { symbols: ['BTCUSDT'], maxOrderUsd: -5, maxDailyUsd: 10 }],
    ['NaN daily cap', { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: NaN }],
    ['Infinity daily cap', { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: Infinity }],
    ['string cap', { symbols: ['BTCUSDT'], maxOrderUsd: '100', maxDailyUsd: 500 }],
    ['order cap above daily cap', { symbols: ['BTCUSDT'], maxOrderUsd: 600, maxDailyUsd: 500 }],
    ['cap above the hard ceiling', { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: 10_000_001 }],
  ])('rejects %s', (_label, input) => {
    expect(() => parseLimits(input)).toThrow(LimitsValidationError);
  });

  it('rejects more than 20 symbols', () => {
    const symbols = Array.from({ length: 21 }, (_, i) => `A${String(i).padStart(2, '0')}USDT`);
    expect(() => parseLimits({ symbols, maxOrderUsd: 1, maxDailyUsd: 1 })).toThrow(LimitsValidationError);
  });
});
