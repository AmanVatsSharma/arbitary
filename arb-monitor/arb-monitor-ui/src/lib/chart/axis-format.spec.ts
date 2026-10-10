import {
  crosshairTime,
  fmtCompact,
  formatAxisPrice,
  formatCountdown,
  formatTimeLabel,
  priceDecimals,
  timeTickIndices,
} from './axis-format';

const utc = (iso: string) => Date.parse(iso);

describe('priceDecimals', () => {
  it.each([
    [5, 0],
    [0.5, 1],
    [0.25, 2],
    [2, 0],
    [0.01, 2],
    [0.0000002, 7],
    [1.5e-8, 9],
    [100, 0],
  ])('needs %p decimals for a step of %p', (step, decimals) => {
    expect(priceDecimals(step)).toBe(decimals);
  });
});

describe('formatAxisPrice', () => {
  it('groups thousands and uses the decimals it is given', () => {
    expect(formatAxisPrice(2496.5, 1)).toBe('2,496.5');
    expect(formatAxisPrice(68000, 2)).toBe('68,000.00');
    expect(formatAxisPrice(0.0000122, 7)).toBe('0.0000122');
  });
});

describe('fmtCompact (axis volume, not money)', () => {
  it.each([
    [0, '0'],
    [7.5, '7.50'],
    [42.34, '42.3'],
    [999.4, '999'],
    [1234, '1.23K'],
    [1_500_000, '1.50M'],
    [2_500_000_000, '2.50B'],
  ])('%p reads %s', (v, text) => {
    expect(fmtCompact(v)).toBe(text);
  });

  it('is a dash for something that is not a number', () => {
    expect(fmtCompact(NaN)).toBe('-');
  });
});

describe('formatTimeLabel', () => {
  it('shows the clock time inside a day, and the date when the day changes', () => {
    expect(formatTimeLabel(utc('2026-10-10T09:30:00Z'), '15m', utc('2026-10-10T09:15:00Z'))).toBe('09:30');
    expect(formatTimeLabel(utc('2026-10-11T00:00:00Z'), '15m', utc('2026-10-10T23:45:00Z'))).toBe('11 Oct');
    expect(formatTimeLabel(utc('2026-10-10T09:30:00Z'), '1h')).toBe('09:30');
  });

  it('shows the day of the month for daily bars, the month name at a new month, the year at a new year', () => {
    expect(formatTimeLabel(utc('2026-10-10T00:00:00Z'), '1d', utc('2026-10-09T00:00:00Z'))).toBe('10');
    expect(formatTimeLabel(utc('2026-11-01T00:00:00Z'), '1d', utc('2026-10-31T00:00:00Z'))).toBe('Nov');
    expect(formatTimeLabel(utc('2027-01-01T00:00:00Z'), '1d', utc('2026-12-31T00:00:00Z'))).toBe('2027');
  });

  it('handles weekly bars like daily ones', () => {
    expect(formatTimeLabel(utc('2026-10-05T00:00:00Z'), '1w', utc('2026-09-28T00:00:00Z'))).toBe('Oct');
  });
});

describe('crosshairTime', () => {
  it('is the full UTC date and time for intraday bars, and the date for daily ones', () => {
    expect(crosshairTime(utc('2026-10-10T09:30:00Z'), '15m')).toBe('Sat 10 Oct 2026  09:30');
    expect(crosshairTime(utc('2026-10-10T00:00:00Z'), '1d')).toBe('Sat 10 Oct 2026');
  });
});

describe('formatCountdown', () => {
  it.each([
    [0, '00:00'],
    [5_000, '00:05'],
    [754_000, '12:34'],
    [3_754_000, '1:02:34'],
    [90_000_000, '1d 01h'],
  ])('%p ms reads %s', (ms, text) => {
    expect(formatCountdown(ms)).toBe(text);
  });
});

describe('timeTickIndices', () => {
  const t0 = utc('2026-10-10T00:00:00Z');
  const times = Array.from({ length: 200 }, (_, i) => t0 + i * 900_000); // 15-minute bars

  it('labels bars on round clock times, spaced at least the minimum apart', () => {
    const idx = timeTickIndices(times, 0, 199, 900_000, 9, 90);
    expect(idx.length).toBeGreaterThan(3);
    // 90px at 9px a bar is 10 bars; the first round clock step that is 10 bars or more is 3 hours (12 bars)
    expect(new Set(idx.slice(1).map((v, i) => v - idx[i]))).toEqual(new Set([12]));
    expect(idx.every((i) => times[i] % (3 * 3_600_000) === 0)).toBe(true);
  });

  it('labels fewer bars when zoomed out and more when zoomed in', () => {
    const wide = timeTickIndices(times, 0, 199, 900_000, 3, 90);
    const narrow = timeTickIndices(times, 0, 199, 900_000, 30, 90);
    const gap = (a: number[]) => a[1] - a[0];
    expect(gap(wide)).toBeGreaterThan(gap(narrow));
  });

  it('keeps the same labels while panning (they belong to times, not to the screen)', () => {
    const a = timeTickIndices(times, 0, 100, 900_000, 9, 90);
    const b = timeTickIndices(times, 50, 150, 900_000, 9, 90);
    const overlap = a.filter((i) => i >= 50 && i <= 100);
    expect(b.filter((i) => i <= 100)).toEqual(overlap);
  });

  it('is empty for no bars', () => {
    expect(timeTickIndices([], 0, 0, 900_000, 9, 90)).toEqual([]);
  });
});
