import { flagLabel, fmtBps, lifetimeLabel, minVolume, rttLabel } from './scanner-format';

describe('fmtBps', () => {
  it('signs the number and keeps one decimal, with the unit', () => {
    expect(fmtBps(2.64)).toBe('+2.6 bps');
    expect(fmtBps(-11.62)).toBe('-11.6 bps');
    expect(fmtBps(0)).toBe('0.0 bps');
  });

  it('shows very large gaps without losing the sign or breaking the layout', () => {
    expect(fmtBps(68582.5)).toBe('+68,582.5 bps');
  });

  it('shows a missing value as a dash', () => {
    expect(fmtBps(null)).toBe('-');
    expect(fmtBps(NaN)).toBe('-');
  });
});

describe('lifetimeLabel', () => {
  it('says "under one scan" for a gap seen once, because that is all the 3 s snapshot can tell', () => {
    expect(lifetimeLabel(0, 3000)).toBe('under 3 s');
  });

  it('counts seconds, then minutes and seconds, then hours', () => {
    expect(lifetimeLabel(54_152, 3000)).toBe('54 s');
    expect(lifetimeLabel(130_000, 3000)).toBe('2 min 10 s');
    expect(lifetimeLabel(120_000, 3000)).toBe('2 min');
    expect(lifetimeLabel(3_900_000, 3000)).toBe('1 h 5 min');
  });

  it('is a dash for nothing', () => {
    expect(lifetimeLabel(null, 3000)).toBe('-');
  });
});

describe('minVolume', () => {
  it('is the smaller of the two legs, and null when either is unknown', () => {
    expect(minVolume(5_000_000, 800_000)).toBe(800_000);
    expect(minVolume(null, 800_000)).toBeNull();
    expect(minVolume(5, null)).toBeNull();
  });
});

describe('rttLabel', () => {
  it('shows the slower of the two venues, since an order needs both legs', () => {
    expect(rttLabel(140, 13)).toBe('140 ms');
    expect(rttLabel(13, 59)).toBe('59 ms');
  });

  it('is a dash when either delay is unknown', () => {
    expect(rttLabel(null, 13)).toBe('-');
  });
});

describe('flagLabel', () => {
  it('explains every flag in a few plain words', () => {
    expect(flagLabel('suspicious_gap')).toMatch(/different asset|same ticker/i);
    expect(flagLabel('thin')).toMatch(/volume/i);
    expect(flagLabel('volume_unknown')).toMatch(/volume/i);
    expect(flagLabel('wide_spread')).toMatch(/spread/i);
  });
});
