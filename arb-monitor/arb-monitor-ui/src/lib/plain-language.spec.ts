import type { ExchangeType, FollowStats, Verdict, VenueFeedHealth } from '@arb-monitor/shared-types';
import {
  bpsToUsd,
  copyingSentence,
  executableSentence,
  feeChoices,
  feePercent,
  firstMoverSentence,
  moneyAnswer,
  sureLabel,
  timingCaveat,
  usdWhole,
} from './plain-language';

const feed = (venue: ExchangeType, resolutionMs: number | null): VenueFeedHealth => ({
  venue,
  state: 'live',
  messagesPerSec: 10,
  ticksPerSec: 1,
  lastMessageAgeMs: 10,
  medianGapMs: 100,
  p95GapMs: 200,
  resolutionMs,
  exchangeStampLagMs: null,
  spreadBps: 0.01,
  reconnects: 0,
  channel: 'test',
});

const verdict = (over: Partial<Verdict> = {}): Verdict => ({
  kind: 'leader',
  headline: 'x',
  detail: 'y',
  confidence: 'high',
  leader: 'binance',
  leaders: ['binance'],
  followers: [{ venue: 'kucoin', lagMs: 43, confidence: 'high' }],
  fitErrorMs: 5,
  ...over,
});

const stats = (over: Partial<FollowStats> = {}): FollowStats => ({
  detected: 40,
  traded: 30,
  caughtUp: 10,
  noData: 0,
  winRateGross: 0.6,
  winRateNet: 0.1,
  meanGrossBps: 0.6,
  medianGrossBps: 0.5,
  meanNetBps: -19.4,
  totalNetBps: -582,
  breakEvenFeeBpsPerSide: 0.3,
  medianResponseMs: 40,
  ...over,
});

describe('dollar maths', () => {
  it('treats 1 bp as $1 per $10,000', () => {
    expect(bpsToUsd(1, 10_000)).toBeCloseTo(1, 10);
    expect(bpsToUsd(0.6, 10_000)).toBeCloseTo(0.6, 10);
    expect(bpsToUsd(0.6, 100_000)).toBeCloseTo(6, 10);
    expect(bpsToUsd(-2, 1_000)).toBeCloseTo(-0.2, 10);
  });

  it('formats trade sizes and fee percentages', () => {
    expect(usdWhole(10_000)).toBe('$10,000');
    expect(usdWhole(1_000)).toBe('$1,000');
    expect(feePercent(10)).toBe('0.10%');
    expect(feePercent(5)).toBe('0.05%');
    expect(feePercent(3)).toBe('0.03%');
    expect(feePercent(0)).toBe('0%');
  });

  it('offers the standard fee of the follower, a discount and zero', () => {
    const okx = feeChoices('okx');
    expect(okx.map((f) => f.id)).toEqual(['standard', 'discounted', 'zero']);
    expect(okx.map((f) => f.bpsPerSide)).toEqual([10, 3, 0]);
    expect(okx[0].label).toBe('Standard (0.10%)');
    expect(feeChoices('mexc')[0].bpsPerSide).toBe(5);
    expect(feeChoices('mexc')[0].label).toBe('Standard (0.05%)');
  });
});

describe('who moves first, in a sentence', () => {
  it('names one leader and how much later the others see the move', () => {
    expect(firstMoverSentence(verdict())).toBe(
      'Binance shows price moves first. The same move reaches KuCoin about 40 ms later. A blink takes about 300 ms.',
    );
  });

  it('names leaders that move together and lists every follower', () => {
    const v = verdict({
      leaders: ['binance', 'okx'],
      followers: [
        { venue: 'kucoin', lagMs: 43, confidence: 'high' },
        { venue: 'mexc', lagMs: 88, confidence: 'moderate' },
      ],
    });
    expect(firstMoverSentence(v)).toBe(
      'Binance and OKX show price moves first. The same move reaches KuCoin about 40 ms later and MEXC about 90 ms later. A blink takes about 300 ms.',
    );
  });

  it('never shows a head start under 10 ms', () => {
    const v = verdict({ followers: [{ venue: 'okx', lagMs: 3, confidence: 'low' }] });
    expect(firstMoverSentence(v)).toContain('OKX about 10 ms later');
  });

  it('names nobody when there is no signal', () => {
    const v = verdict({ kind: 'inconclusive', confidence: 'none', leaders: [], leader: null, followers: [] });
    const s = firstMoverSentence(v);
    expect(s).toMatch(/^Not enough data yet/);
    expect(s).not.toMatch(/Binance|OKX|KuCoin|MEXC/);
  });

  it('says so when the exchanges move together', () => {
    const v = verdict({ kind: 'simultaneous', leaders: [], leader: null, followers: [] });
    expect(firstMoverSentence(v)).toContain('almost the same moment');
  });

  it('puts confidence in plain words', () => {
    expect(sureLabel('high')).toBe('High');
    expect(sureLabel('moderate')).toBe('Moderate');
    expect(sureLabel('low')).toBe('Low');
    expect(sureLabel('none')).toBe('Not enough data');
  });
});

describe('timing caveat for coarse feeds', () => {
  it('warns about one coarse venue named in the answer', () => {
    const feeds = [feed('binance', 20), feed('kucoin', 40), feed('mexc', 102)];
    const v = verdict({ followers: [{ venue: 'mexc', lagMs: 93, confidence: 'moderate' }] });
    expect(timingCaveat(v, feeds)).toBe('MEXC sends prices about every 100 ms, so its timing is only approximate.');
  });

  it('combines several coarse venues into one line', () => {
    const feeds = [feed('binance', 20), feed('okx', 140), feed('kucoin', 830), feed('mexc', 100)];
    const v = verdict({
      leaders: ['binance', 'okx'],
      followers: [
        { venue: 'kucoin', lagMs: 105, confidence: 'moderate' },
        { venue: 'mexc', lagMs: 162, confidence: 'moderate' },
      ],
    });
    expect(timingCaveat(v, feeds)).toBe(
      'OKX (about every 140 ms), KuCoin (about every 830 ms) and MEXC (about every 100 ms) send prices in steps, so their timing is only approximate.',
    );
  });

  it('stays quiet for fine feeds and for venues not in the answer', () => {
    const feeds = [feed('binance', 50), feed('okx', 2_041), feed('mexc', null)];
    const v = verdict({ leaders: ['binance'], followers: [{ venue: 'kucoin', lagMs: 40, confidence: 'high' }] });
    expect(timingCaveat(v, feeds)).toBeNull();
  });

  it('names nothing when the answer names no venue', () => {
    const v = verdict({ kind: 'inconclusive', confidence: 'none', leaders: [], leader: null, followers: [] });
    expect(timingCaveat(v, [feed('mexc', 102)])).toBeNull();
  });
});

describe('would copying it make money', () => {
  it('shows a loss when the standard fee is far above the break-even fee', () => {
    const a = moneyAnswer(stats(), 10, 10_000);
    expect(a.kind).toBe('loss');
    expect(a.headline).toBe('You would have lost money');
    expect(a.grossUsd).toBeCloseTo(0.6, 10);
    expect(a.feesUsd).toBeCloseTo(20, 10);
    expect(a.netUsd).toBeCloseTo(-19.4, 10);
    expect(a.feePerSideUsd).toBeCloseTo(10, 10);
    expect(a.whatWouldChange).toContain('$0.30');
    expect(a.whatWouldChange).toContain('$10.00');
    expect(a.whatWouldChange).toContain('about 33 times too high');
    expect(a.caveat).toContain('30 simulated trades');
    expect(a.caveat).toContain('not modelled');
  });

  it('scales every figure with the trade size', () => {
    const a = moneyAnswer(stats(), 10, 100_000);
    expect(a.grossUsd).toBeCloseTo(6, 10);
    expect(a.feesUsd).toBeCloseTo(200, 10);
    expect(a.netUsd).toBeCloseTo(-194, 10);
  });

  it('shows a gain with zero fees, and flags zero fees as a best case', () => {
    const a = moneyAnswer(stats(), 0, 10_000);
    expect(a.kind).toBe('gain');
    expect(a.headline).toBe('You would have made money on average');
    expect(a.netUsd).toBeCloseTo(0.6, 10);
    expect(a.whatWouldChange).toContain('$0.30');
    expect(a.whatWouldChange).toContain('still leave a gain');
    expect(a.caveat).toContain('best case');
  });

  it('says broken even when the net rounds to zero dollars', () => {
    const a = moneyAnswer(stats(), 0.3, 10_000);
    expect(a.kind).toBe('even');
    expect(a.headline).toBe('You would have broken even');
  });

  it('says there is nothing to protect when copying earns nothing before fees', () => {
    const a = moneyAnswer(stats({ meanGrossBps: -0.2, meanNetBps: -20.2 }), 10, 10_000);
    expect(a.kind).toBe('no-gain');
    expect(a.headline).toBe('Copying it earns nothing, even before fees');
    expect(a.grossUsd).toBeCloseTo(-0.2, 10);
    expect(a.whatWouldChange).toContain('no gain to protect');
  });

  it('shows no dollar figures without enough simulated trades', () => {
    const a = moneyAnswer(stats({ traded: 4 }), 10, 10_000);
    expect(a.kind).toBe('insufficient');
    expect(a.headline).toBe('Not enough data yet');
    expect(a.detail).toContain('Only 4 simulated trades');
    expect(a.grossUsd).toBeNull();
    expect(a.feesUsd).toBeNull();
    expect(a.netUsd).toBeNull();
    expect(a.whatWouldChange).toBe('');
  });

  it('handles a missing average without inventing one', () => {
    const a = moneyAnswer(stats({ meanGrossBps: null, meanNetBps: null }), 10, 10_000);
    expect(a.kind).toBe('insufficient');
    expect(a.netUsd).toBeNull();
  });
});

describe('the pair and who can trade', () => {
  it('names the pair being replayed', () => {
    expect(copyingSentence('binance', 'kucoin')).toBe("Copying Binance's moves on KuCoin.");
  });

  it('says only Binance can be traded here', () => {
    expect(executableSentence('binance')).toContain('can place orders on');
    expect(executableSentence('okx')).toContain('analysis only');
    expect(executableSentence('okx')).toContain('OKX');
  });
});
