import { parseFollowQuery, parseOverviewQuery, parseSeriesQuery } from './query';

const fee = (v: string) => ({ binance: 10, okx: 10, kucoin: 10, mexc: 5 } as Record<string, number>)[v];

describe('parseOverviewQuery', () => {
  it('uses defaults when nothing is given', () => {
    expect(parseOverviewQuery({})).toEqual({ ok: true, value: { windowSec: 300, binMs: 100 } });
  });
  it('accepts values in range', () => {
    expect(parseOverviewQuery({ windowSec: '900', binMs: '50' })).toEqual({ ok: true, value: { windowSec: 900, binMs: 50 } });
  });
  it('rejects a resolution that is needlessly fine for the window (too many time steps)', () => {
    expect(parseOverviewQuery({ windowSec: '900', binMs: '25' })).toMatchObject({ ok: false, message: expect.stringContaining('binMs') });
    expect(parseOverviewQuery({ windowSec: '300', binMs: '25' })).toMatchObject({ ok: true });
    expect(parseOverviewQuery({ windowSec: '900', binMs: '50' })).toMatchObject({ ok: true });
  });

  it('rejects non-numbers and out-of-range values with a message naming the field', () => {
    expect(parseOverviewQuery({ windowSec: 'abc' })).toEqual({ ok: false, message: expect.stringContaining('windowSec') });
    expect(parseOverviewQuery({ windowSec: '5' })).toMatchObject({ ok: false });
    expect(parseOverviewQuery({ binMs: '5000' })).toMatchObject({ ok: false, message: expect.stringContaining('binMs') });
    expect(parseOverviewQuery({ windowSec: '1e9' })).toMatchObject({ ok: false });
  });
});

describe('parseSeriesQuery', () => {
  it('defaults and validates', () => {
    expect(parseSeriesQuery({})).toEqual({ ok: true, value: { windowSec: 60, points: 600 } });
    expect(parseSeriesQuery({ windowSec: '20', points: '400' })).toEqual({ ok: true, value: { windowSec: 20, points: 400 } });
    expect(parseSeriesQuery({ points: '100000' })).toMatchObject({ ok: false });
    expect(parseSeriesQuery({ windowSec: '-1' })).toMatchObject({ ok: false });
  });
});

describe('parseFollowQuery', () => {
  it('fills defaults, taking the fee from the follower venue', () => {
    const r = parseFollowQuery({}, fee);
    expect(r).toEqual({
      ok: true,
      value: { leader: 'binance', follower: 'okx', thresholdBps: 1.5, triggerWindowMs: 500, latencyMs: 50, holdMs: 1000, feeBpsPerSide: 10, windowSec: 900 },
    });
    const m = parseFollowQuery({ leader: 'binance', follower: 'mexc' }, fee);
    expect(m).toMatchObject({ ok: true, value: { feeBpsPerSide: 5 } });
  });

  it('keeps Lead-Lag to the four venues it records live: Bitget is refused as a leader or follower', () => {
    expect(parseFollowQuery({ leader: 'bitget', follower: 'okx' }, fee).ok).toBe(false);
    expect(parseFollowQuery({ leader: 'binance', follower: 'bitget' }, fee).ok).toBe(false);
  });

  it('accepts explicit parameters', () => {
    const r = parseFollowQuery(
      { leader: 'okx', follower: 'binance', thresholdBps: '2.5', triggerWindowMs: '300', latencyMs: '120', holdMs: '2000', feeBpsPerSide: '0', windowSec: '600' },
      fee,
    );
    expect(r).toEqual({
      ok: true,
      value: { leader: 'okx', follower: 'binance', thresholdBps: 2.5, triggerWindowMs: 300, latencyMs: 120, holdMs: 2000, feeBpsPerSide: 0, windowSec: 600 },
    });
  });

  it('rejects an unknown venue, the same venue twice, and out-of-range numbers', () => {
    expect(parseFollowQuery({ leader: 'ftx' }, fee)).toMatchObject({ ok: false, message: expect.stringContaining('leader') });
    expect(parseFollowQuery({ follower: 'nope' }, fee)).toMatchObject({ ok: false, message: expect.stringContaining('follower') });
    expect(parseFollowQuery({ leader: 'okx', follower: 'okx' }, fee)).toMatchObject({ ok: false, message: expect.stringContaining('different') });
    expect(parseFollowQuery({ thresholdBps: '0' }, fee)).toMatchObject({ ok: false });
    expect(parseFollowQuery({ latencyMs: '99999' }, fee)).toMatchObject({ ok: false });
    expect(parseFollowQuery({ holdMs: '10' }, fee)).toMatchObject({ ok: false });
    expect(parseFollowQuery({ feeBpsPerSide: '-1' }, fee)).toMatchObject({ ok: false });
    expect(parseFollowQuery({ windowSec: 'x' }, fee)).toMatchObject({ ok: false });
  });
});
