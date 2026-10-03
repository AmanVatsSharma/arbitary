import { dailyWindowStart } from './daily-window';

describe('dailyWindowStart (UTC calendar day)', () => {
  it('returns 00:00 UTC of the same day', () => {
    expect(dailyWindowStart(new Date('2026-10-03T15:30:12.345Z')).toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });
  it('is stable exactly at midnight', () => {
    expect(dailyWindowStart(new Date('2026-10-03T00:00:00.000Z')).toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });
  it('stays on the same day one millisecond before midnight', () => {
    expect(dailyWindowStart(new Date('2026-10-03T23:59:59.999Z')).toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });
  it('handles month and year boundaries', () => {
    expect(dailyWindowStart(new Date('2027-01-01T00:00:01Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
