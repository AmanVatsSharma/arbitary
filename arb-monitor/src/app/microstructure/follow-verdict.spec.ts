import type { FollowParams, FollowStats } from '@arb-monitor/shared-types';
import { buildFollowNotes, buildFollowVerdict } from './follow-verdict';

const params: FollowParams = {
  leader: 'binance',
  follower: 'okx',
  thresholdBps: 1.5,
  triggerWindowMs: 500,
  latencyMs: 50,
  holdMs: 1000,
  feeBpsPerSide: 10,
  windowSec: 900,
};

const stats = (over: Partial<FollowStats> = {}): FollowStats => ({
  detected: 100,
  traded: 80,
  caughtUp: 20,
  noData: 0,
  winRateGross: 0.7,
  winRateNet: 0,
  meanGrossBps: 3,
  medianGrossBps: 2.5,
  meanNetBps: -17,
  totalNetBps: -1360,
  breakEvenFeeBpsPerSide: 1.5,
  medianResponseMs: 180,
  ...over,
});

describe('buildFollowVerdict', () => {
  it('refuses to judge from too few events and says what to change', () => {
    const v = buildFollowVerdict(stats({ traded: 4, detected: 6 }), params);
    expect(v.kind).toBe('insufficient');
    expect(v.detail).toMatch(/threshold|longer window/i);
  });

  it('calls out that fees consume a real but small edge, with the break-even fee', () => {
    const v = buildFollowVerdict(stats(), params);
    expect(v.kind).toBe('fees-dominate');
    expect(v.headline).toMatch(/fees/i);
    expect(v.detail).toContain('3.0 bps'); // gross
    expect(v.detail).toContain('20.0 bps'); // round trip fees
    expect(v.detail).toContain('1.5 bps per side'); // break-even
    expect(v.detail).toContain('180 ms');
  });

  it('reports a net edge only when the average trade is positive after fees and most trades win', () => {
    const v = buildFollowVerdict(stats({ meanNetBps: 1.2, winRateNet: 0.6, meanGrossBps: 3.2 }), { ...params, feeBpsPerSide: 1 });
    expect(v.kind).toBe('edge');
    expect(v.headline).toContain('+1.2');
    expect(v.detail).toMatch(/not a guarantee|simulation/i);
  });

  it('does not call a positive average an edge when most trades lose', () => {
    const v = buildFollowVerdict(stats({ meanNetBps: 0.3, winRateNet: 0.35, meanGrossBps: 2.3 }), { ...params, feeBpsPerSide: 1 });
    expect(v.kind).not.toBe('edge');
  });

  it('says there is no followable edge when even the gross result is not positive', () => {
    const v = buildFollowVerdict(stats({ meanGrossBps: -0.8, meanNetBps: -20.8, winRateGross: 0.3, breakEvenFeeBpsPerSide: -0.4 }), params);
    expect(v.kind).toBe('no-edge');
    expect(v.detail).toMatch(/caught up|spread/i);
  });
});

describe('buildFollowNotes', () => {
  it('always states what the simulation does and does not include', () => {
    const n = buildFollowNotes(params, 900).join(' ');
    expect(n).toMatch(/spread/i);
    expect(n).toMatch(/both sides/i);
    expect(n).toMatch(/queue|partial fills/i);
  });

  it('says plainly that only Binance can be traded here', () => {
    expect(buildFollowNotes(params, 900).join(' ')).toMatch(/only place orders on Binance/i);
    const asBinance = buildFollowNotes({ ...params, leader: 'okx', follower: 'binance' }, 900).join(' ');
    expect(asBinance).toMatch(/Binance is the follower|can be acted on/i);
  });

  it('warns when less history exists than the window asked for', () => {
    expect(buildFollowNotes(params, 120).join(' ')).toMatch(/120 s of history|only 120/i);
    expect(buildFollowNotes(params, 900).join(' ')).not.toMatch(/only \d+ s of history/i);
  });
});
