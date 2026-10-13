import { clampField, DEFAULT_FEE_BPS, defaultFollowParams, FOLLOW_LIMITS, sameParams } from './follow-form';

describe('clampField', () => {
  it('accepts a number inside the range', () => {
    expect(clampField('1.5', FOLLOW_LIMITS.thresholdBps)).toBe(1.5);
  });
  it('pulls an out-of-range number to the nearest limit', () => {
    expect(clampField('0', FOLLOW_LIMITS.thresholdBps)).toBe(0.2);
    expect(clampField('9999', FOLLOW_LIMITS.latencyMs)).toBe(2000);
    expect(clampField('-5', FOLLOW_LIMITS.feeBpsPerSide)).toBe(0);
  });
  it('returns null for text that is not a number, so the field keeps its last good value', () => {
    expect(clampField('', FOLLOW_LIMITS.holdMs)).toBeNull();
    expect(clampField('abc', FOLLOW_LIMITS.holdMs)).toBeNull();
    expect(clampField('1e500', FOLLOW_LIMITS.holdMs)).toBeNull();
  });
});

describe('defaultFollowParams', () => {
  it('uses the follower venue fee and a leader different from the follower', () => {
    const p = defaultFollowParams('binance', 'mexc');
    expect(p.leader).toBe('binance');
    expect(p.follower).toBe('mexc');
    expect(p.feeBpsPerSide).toBe(5);
    expect(defaultFollowParams('binance', 'okx').feeBpsPerSide).toBe(10);
    expect(DEFAULT_FEE_BPS.bitget).toBe(10);
  });
  it('never returns the same venue on both sides', () => {
    const p = defaultFollowParams('okx', 'okx');
    expect(p.leader).not.toBe(p.follower);
  });
});

describe('sameParams', () => {
  it('compares every field', () => {
    const a = defaultFollowParams('binance', 'okx');
    expect(sameParams(a, { ...a })).toBe(true);
    expect(sameParams(a, { ...a, holdMs: a.holdMs + 1 })).toBe(false);
    expect(sameParams(a, { ...a, follower: 'mexc' })).toBe(false);
  });
});
