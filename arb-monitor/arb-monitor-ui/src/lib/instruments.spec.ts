import type { InstrumentInfo } from '@arb-monitor/shared-types';
import {
  fmtBps,
  fmtInstrumentPrice,
  INSTRUMENT_MAX_AGE_MS,
  instrumentLiquidity,
  instrumentPrice,
  isUsdtSymbol,
} from './instruments';
import { REFERENCE_PRICE_MAX_AGE_MS } from './reference-price';

const info = (over: Partial<InstrumentInfo> = {}): InstrumentInfo => ({
  exchange: 'binance',
  symbol: 'ETHUSDT',
  base: 'ETH',
  quote: 'USDT',
  bid: 2500,
  ask: 2501,
  spreadBps: 4,
  volume24hUsd: 5_000_000,
  ageMs: 1_200,
  ...over,
});

describe('fmtInstrumentPrice', () => {
  it.each([
    [68000.1, '68,000.10'],
    [2496.94, '2,496.94'],
    [109.98, '109.98'],
    [2.5, '2.50'],
    [0.6885, '0.6885'],
    [0.0966, '0.0966'],
    [0.00001234, '0.00001234'],
  ])('shows %p as %s, keeping the digits that matter', (value, expected) => {
    expect(fmtInstrumentPrice(value)).toBe(expected);
  });

  it.each([null, undefined, NaN, Infinity, 0, -1])('shows a dash for %p instead of inventing a number', (value) => {
    expect(fmtInstrumentPrice(value as number | null)).toBe('-');
  });
});

describe('fmtBps', () => {
  it('shows small gaps with two decimals and larger ones with one', () => {
    expect(fmtBps(0.04)).toBe('0.04 bps');
    expect(fmtBps(4)).toBe('4.00 bps');
    expect(fmtBps(21.64)).toBe('21.6 bps');
  });

  it('shows a dash when the gap is unknown', () => {
    expect(fmtBps(null)).toBe('-');
    expect(fmtBps(NaN)).toBe('-');
  });
});

describe('instrumentPrice (mirrors the server rule: ask for a buy, bid for a sell, nothing stale)', () => {
  it('gives the ask for a buy and the bid for a sell with the age', () => {
    expect(instrumentPrice(info(), 'buy')).toEqual({ price: 2501, ageMs: 1_200 });
    expect(instrumentPrice(info(), 'sell')).toEqual({ price: 2500, ageMs: 1_200 });
  });

  it('is null once the price is older than the 10 second rule, and exactly at it is still fine', () => {
    expect(instrumentPrice(info({ ageMs: INSTRUMENT_MAX_AGE_MS }), 'buy')).not.toBeNull();
    expect(instrumentPrice(info({ ageMs: INSTRUMENT_MAX_AGE_MS + 1 }), 'buy')).toBeNull();
  });

  it('is null with no price, no age, no instrument, or an unusable price', () => {
    expect(instrumentPrice(info({ ask: null }), 'buy')).toBeNull();
    expect(instrumentPrice(info({ ageMs: null }), 'buy')).toBeNull();
    expect(instrumentPrice(null, 'buy')).toBeNull();
    expect(instrumentPrice(info({ ask: 0 }), 'buy')).toBeNull();
  });

  it('counts the time since the poll, because the server reported the age when it answered', () => {
    expect(instrumentPrice(info({ ageMs: 9_000 }), 'buy', 500)).toEqual({ price: 2501, ageMs: 9_500 });
    expect(instrumentPrice(info({ ageMs: 9_000 }), 'buy', 1_500)).toBeNull();
  });

  it('uses the same freshness limit as the live-quote rule', () => {
    expect(INSTRUMENT_MAX_AGE_MS).toBe(REFERENCE_PRICE_MAX_AGE_MS);
  });
});

describe('instrumentLiquidity', () => {
  it('passes spread and volume through, null when there is no instrument', () => {
    expect(instrumentLiquidity(info())).toEqual({ spreadBps: 4, volume24hUsd: 5_000_000 });
    expect(instrumentLiquidity(info({ spreadBps: null, volume24hUsd: null }))).toEqual({ spreadBps: null, volume24hUsd: null });
    expect(instrumentLiquidity(null)).toBeUndefined();
  });
});

describe('isUsdtSymbol', () => {
  it.each(['BTCUSDT', 'ETHUSDT', '1000SATSUSDT'])('accepts %s', (s) => expect(isUsdtSymbol(s)).toBe(true));
  it.each(['', 'btcusdt', 'ETHBTC', 'USDT', 'ETH-USDT', 'ETH/USDT', 'A'.repeat(20) + 'USDT'])('rejects %p', (s) =>
    expect(isUsdtSymbol(s)).toBe(false),
  );
});
