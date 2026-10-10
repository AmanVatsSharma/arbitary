import { DEFAULT_LIMITS, LimitsValidationError, parseLimits } from './limits';

const base = { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: 1 };

describe('limits', () => {
  it('defaults: any listed USDT pair, BTCUSDT always allowed, $250 per order, $1000 per day, thin-market guard on', () => {
    expect(DEFAULT_LIMITS).toEqual({
      symbols: ['BTCUSDT'],
      maxOrderUsd: 250,
      maxDailyUsd: 1000,
      allowAnySymbol: true,
      maxSpreadBps: 50,
      minVolume24hUsd: 250_000,
    });
  });

  it('accepts valid limits and normalises symbols (trim, uppercase, dedupe)', () => {
    expect(
      parseLimits({
        symbols: [' btcusdt ', 'ETHUSDT', 'BTCUSDT'],
        maxOrderUsd: 100,
        maxDailyUsd: 500,
        allowAnySymbol: true,
        maxSpreadBps: 30,
        minVolume24hUsd: 100_000,
      }),
    ).toEqual({
      symbols: ['BTCUSDT', 'ETHUSDT'],
      maxOrderUsd: 100,
      maxDailyUsd: 500,
      allowAnySymbol: true,
      maxSpreadBps: 30,
      minVolume24hUsd: 100_000,
    });
  });

  describe('a limits object saved before the new fields existed', () => {
    it('keeps its explicit symbol list as the only allowed symbols (never silently widened)', () => {
      const parsed = parseLimits({ symbols: ['BTCUSDT'], maxOrderUsd: 100, maxDailyUsd: 500 });
      expect(parsed.allowAnySymbol).toBe(false);
    });

    it('gets the default thin-market thresholds', () => {
      const parsed = parseLimits({ symbols: ['BTCUSDT'], maxOrderUsd: 100, maxDailyUsd: 500 });
      expect(parsed.maxSpreadBps).toBe(50);
      expect(parsed.minVolume24hUsd).toBe(250_000);
    });
  });

  describe('allowAnySymbol', () => {
    it('does not need a symbol list when it is on', () => {
      const parsed = parseLimits({ ...base, symbols: [], allowAnySymbol: true });
      expect(parsed.symbols).toEqual([]);
      expect(parseLimits({ maxOrderUsd: 1, maxDailyUsd: 1, allowAnySymbol: true }).symbols).toEqual([]);
    });

    it('still needs at least one symbol when it is off', () => {
      expect(() => parseLimits({ ...base, symbols: [], allowAnySymbol: false })).toThrow('At least one symbol is required');
    });

    it.each([['yes'], [1], [null]])('rejects %p', (value) => {
      expect(() => parseLimits({ ...base, allowAnySymbol: value })).toThrow(LimitsValidationError);
    });
  });

  describe('thin-market thresholds', () => {
    it.each([
      ['spread of zero', { maxSpreadBps: 0 }],
      ['spread above 1000 bps', { maxSpreadBps: 1001 }],
      ['spread not a number', { maxSpreadBps: '50' }],
      ['spread NaN', { maxSpreadBps: NaN }],
      ['negative volume', { minVolume24hUsd: -1 }],
      ['volume above the ceiling', { minVolume24hUsd: 1_000_000_001 }],
      ['volume not a number', { minVolume24hUsd: '1000' }],
    ])('rejects %s', (_label, extra) => {
      expect(() => parseLimits({ ...base, ...extra })).toThrow(LimitsValidationError);
    });

    it('lets the owner switch the volume floor off with zero', () => {
      expect(parseLimits({ ...base, minVolume24hUsd: 0 }).minVolume24hUsd).toBe(0);
    });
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
