import { fmtFixed, fmtMoney, fmtMoneyWhole, fmtMsOrDash, fmtSignedMoney, fmtUtcDateTime } from './format';

describe('fmtMoney', () => {
  it('writes exact amounts without abbreviation', () => {
    expect(fmtMoney(1000)).toBe('$1,000.00');
    expect(fmtMoney(250.5)).toBe('$250.50');
    expect(fmtMoney(10_000_000)).toBe('$10,000,000.00');
    expect(fmtMoney(0)).toBe('$0.00');
  });
});

describe('fmtUtcDateTime', () => {
  it('formats an ISO timestamp in UTC to the minute', () => {
    expect(fmtUtcDateTime('2026-10-04T12:03:59.000Z')).toBe('2026-10-04 12:03 UTC');
  });
  it('returns an empty string for garbage', () => {
    expect(fmtUtcDateTime('not a date')).toBe('');
  });
});

describe('fmtMsOrDash', () => {
  it('formats real values', () => {
    expect(fmtMsOrDash(42.5)).toBe('42.5ms');
  });
  it('shows a dash instead of inventing zero for missing or non-finite values', () => {
    expect(fmtMsOrDash(undefined)).toBe('-');
    expect(fmtMsOrDash(null)).toBe('-');
    expect(fmtMsOrDash(NaN)).toBe('-');
    expect(fmtMsOrDash(Infinity)).toBe('-');
  });
  it('treats a negative duration (the backend marks a failed probe as -1) as missing, not as microseconds', () => {
    expect(fmtMsOrDash(-1)).toBe('-');
    expect(fmtMsOrDash(0)).toBe('0µs');
  });
});

describe('fmtSignedMoney', () => {
  it('puts the sign before the dollar sign and always shows two decimals', () => {
    expect(fmtSignedMoney(17.37)).toBe('+$17.37');
    expect(fmtSignedMoney(-109.83)).toBe('-$109.83');
    expect(fmtSignedMoney(-169.3)).toBe('-$169.30');
    expect(fmtSignedMoney(6.9)).toBe('+$6.90');
    expect(fmtSignedMoney(-1234.5)).toBe('-$1,234.50');
  });
  it('shows an amount that rounds to zero without a misleading sign', () => {
    expect(fmtSignedMoney(0)).toBe('$0.00');
    expect(fmtSignedMoney(-0.004)).toBe('$0.00');
    expect(fmtSignedMoney(0.004)).toBe('$0.00');
  });
});

describe('fmtFixed', () => {
  it('keeps trailing zeros so a column lines up', () => {
    expect(fmtFixed(90)).toBe('90.00');
    expect(fmtFixed(120.4)).toBe('120.40');
    expect(fmtFixed(1234567.891)).toBe('1,234,567.89');
    expect(fmtFixed(0.5, 4)).toBe('0.5000');
  });
});

describe('fmtMoneyWhole', () => {
  it('writes the exact dollar amount without cents or abbreviation', () => {
    expect(fmtMoneyWhole(143891987.42)).toBe('$143,891,987');
    expect(fmtMoneyWhole(250000)).toBe('$250,000');
    expect(fmtMoneyWhole(0)).toBe('$0');
  });
});
