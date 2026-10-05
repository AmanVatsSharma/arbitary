import type { PairLeadLag } from '@arb-monitor/shared-types';
import { binAllowed, confidenceLabel, fmtBps, fmtGapMs, fmtLagMs, fmtQuoteAge, lagMatrix, pairSentence, windowLabel } from './leadlag-format';

const pair = (over: Partial<PairLeadLag> = {}): PairLeadLag => ({
  a: 'binance',
  b: 'kucoin',
  lagMs: 42,
  peakCorr: 0.4,
  zeroLagCorr: 0.3,
  peakToNoise: 12,
  activeBins: 400,
  confidence: 'high',
  relation: 'a-leads',
  curve: [],
  ...over,
});

describe('number formats', () => {
  it('signs basis points and keeps small values visible', () => {
    expect(fmtBps(0.314)).toBe('+0.31 bps');
    expect(fmtBps(-1.5)).toBe('-1.50 bps');
    expect(fmtBps(0.0042)).toBe('+0.004 bps');
    expect(fmtBps(null)).toBe('-');
    expect(fmtBps(0)).toBe('0.00 bps');
  });
  it('shows lag in whole milliseconds and never a bare zero', () => {
    expect(fmtLagMs(41.6)).toBe('42 ms');
    expect(fmtLagMs(0.3)).toBe('<1 ms');
    expect(fmtLagMs(null)).toBe('-');
  });
  it('shows an update gap of 0 as under a millisecond', () => {
    expect(fmtGapMs(0)).toBe('<1 ms');
    expect(fmtGapMs(117)).toBe('117 ms');
    expect(fmtGapMs(1800)).toBe('1.8 s');
    expect(fmtGapMs(null)).toBe('-');
  });
  it('labels windows and confidence for people', () => {
    expect(windowLabel(60)).toBe('1 min');
    expect(windowLabel(300)).toBe('5 min');
    expect(windowLabel(900)).toBe('15 min');
    expect(windowLabel(45)).toBe('45 s');
    expect(confidenceLabel('none')).toBe('No signal');
    expect(confidenceLabel('high')).toBe('High');
  });
});

describe('pairSentence', () => {
  it('says who is ahead and by how much, whichever side of the pair it is', () => {
    expect(pairSentence(pair())).toBe('Binance is ahead of KuCoin by about 40 ms');
    expect(pairSentence(pair({ relation: 'b-leads', lagMs: -90 }))).toBe('KuCoin is ahead of Binance by about 90 ms');
  });
  it('says "move together" for a tie and admits when there is no signal', () => {
    expect(pairSentence(pair({ relation: 'simultaneous', lagMs: 3 }))).toBe('Binance and KuCoin move together');
    expect(pairSentence(pair({ relation: 'unclear', confidence: 'none', lagMs: null }))).toBe('No reliable timing relationship between Binance and KuCoin');
  });
});

describe('lagMatrix', () => {
  const venues = ['binance', 'okx', 'kucoin'] as const;
  const pairs: PairLeadLag[] = [
    pair({ a: 'binance', b: 'okx', relation: 'simultaneous', lagMs: 4 }),
    pair({ a: 'binance', b: 'kucoin', relation: 'a-leads', lagMs: 52 }),
    pair({ a: 'okx', b: 'kucoin', relation: 'unclear', confidence: 'none', lagMs: null }),
  ];
  const m = lagMatrix([...venues], pairs);
  const cell = (r: string, c: string) => m.find((x) => x.row === r && x.col === c)!;

  it('has a cell for every ordered pair of different venues', () => {
    expect(m).toHaveLength(6);
    expect(m.some((x) => x.row === x.col)).toBe(false);
  });

  it('shows the lag only in the cell where the row venue is ahead of the column venue', () => {
    expect(cell('binance', 'kucoin')).toMatchObject({ kind: 'ahead', lagMs: 52 });
    expect(cell('kucoin', 'binance').kind).toBe('behind');
  });

  it('marks ties and unmeasurable pairs distinctly', () => {
    expect(cell('binance', 'okx').kind).toBe('together');
    expect(cell('okx', 'binance').kind).toBe('together');
    expect(cell('okx', 'kucoin').kind).toBe('none');
    expect(cell('kucoin', 'okx').kind).toBe('none');
  });

  it('is empty for venues without data', () => {
    expect(lagMatrix(['binance', 'okx'], [])).toEqual([
      expect.objectContaining({ row: 'binance', col: 'okx', kind: 'none' }),
      expect.objectContaining({ row: 'okx', col: 'binance', kind: 'none' }),
    ]);
  });
});

describe('binAllowed', () => {
  it('allows a resolution unless it would need more than 20,000 time steps (the server refuses those)', () => {
    expect(binAllowed(300, 25)).toBe(true); // 12,000 steps
    expect(binAllowed(900, 50)).toBe(true); // 18,000 steps
    expect(binAllowed(900, 25)).toBe(false); // 36,000 steps
    expect(binAllowed(60, 25)).toBe(true);
  });
});

describe('quote age on arrival', () => {
  it('shows a plausible age in milliseconds', () => {
    expect(fmtQuoteAge(42)).toEqual({ text: '42 ms' });
    expect(fmtQuoteAge(0)).toEqual({ text: '0 ms' });
  });

  it('says n/a when the feed carries no timestamp', () => {
    expect(fmtQuoteAge(null)).toEqual({ text: 'n/a' });
  });

  it('never shows an impossible negative age: it means the clocks differ', () => {
    const r = fmtQuoteAge(-1201);
    expect(r.text).toBe('Clock differs');
    expect(r.note).toContain('about 1200 ms behind');
    expect(r.note).toContain('not affected');
  });
});
