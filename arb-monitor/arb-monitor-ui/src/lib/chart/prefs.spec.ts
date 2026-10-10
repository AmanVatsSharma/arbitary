import { ALL_INDICATORS, defaultPrefs, parsePrefs, serializePrefs, toggleIndicator } from './prefs';

describe('defaultPrefs', () => {
  it('opens on 15 minute candles with volume, on a linear scale', () => {
    expect(defaultPrefs()).toEqual({ interval: '15m', type: 'candles', log: false, indicators: ['volume'] });
  });
});

describe('toggleIndicator', () => {
  it('adds an indicator that is off and removes one that is on, leaving the rest alone', () => {
    const on = toggleIndicator(defaultPrefs(), 'rsi');
    expect(on.indicators).toEqual(['volume', 'rsi']);
    expect(toggleIndicator(on, 'volume').indicators).toEqual(['rsi']);
  });

  it('does not change what it was given', () => {
    const p = defaultPrefs();
    toggleIndicator(p, 'macd');
    expect(p.indicators).toEqual(['volume']);
  });
});

describe('parsePrefs', () => {
  it('round-trips', () => {
    const p = { interval: '4h' as const, type: 'heikin' as const, log: true, indicators: ['volume' as const, 'bb' as const, 'rsi' as const] };
    expect(parsePrefs(serializePrefs(p))).toEqual(p);
  });

  it('falls back to the defaults for nothing, broken JSON or the wrong shape', () => {
    expect(parsePrefs(null)).toEqual(defaultPrefs());
    expect(parsePrefs('{nope')).toEqual(defaultPrefs());
    expect(parsePrefs('[1,2]')).toEqual(defaultPrefs());
  });

  it('keeps what is valid and replaces only what is not', () => {
    const r = parsePrefs(JSON.stringify({ interval: '2m', type: 'line', log: 'yes', indicators: ['rsi', 'sparkles', 'rsi', 7] }));
    expect(r.interval).toBe('15m'); // not a timeframe we have
    expect(r.type).toBe('line'); // valid, kept
    expect(r.log).toBe(false); // not a boolean
    expect(r.indicators).toEqual(['rsi']); // unknown and duplicate entries dropped
  });

  it('knows every indicator it can store', () => {
    expect(ALL_INDICATORS).toEqual(['volume', 'sma20', 'sma50', 'ema21', 'ema200', 'bb', 'vwap', 'rsi', 'macd']);
  });
});
