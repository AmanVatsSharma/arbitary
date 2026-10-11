import type { TraderTrade } from '@arb-monitor/shared-types';
import { countSince, haltReason, sumProfit, utcDayStart } from './risk';

const T = (at: number, mode: 'dry_run' | 'live', profit: number | null): Pick<TraderTrade, 'at' | 'mode' | 'realizedProfitUsd'> => ({ at, mode, realizedProfitUsd: profit });

describe('haltReason', () => {
  const base = { realizedTodayUsd: 0, maxDailyLossUsd: 5, mode: 'live' as const };

  it('does not halt after a clean trade, a trade with nothing filled, or dust', () => {
    for (const status of ['filled_both', 'none', 'exposed_dust', 'simulated'] as const) {
      expect(haltReason({ ...base, status, recent: [status] })).toBeNull();
    }
  });

  it('halts at once when a live trade leaves a position that is not flat', () => {
    expect(haltReason({ ...base, status: 'exposed', recent: ['exposed'] })).toMatch(/position/i);
  });

  it('halts after three failed attempts in a row, but not after two, and not when a success breaks the run', () => {
    expect(haltReason({ ...base, status: 'error', recent: ['error', 'error', 'error'] })).toMatch(/three/i);
    expect(haltReason({ ...base, status: 'error', recent: ['error', 'error'] })).toBeNull();
    expect(haltReason({ ...base, status: 'error', recent: ['error', 'filled_both', 'error', 'error'] })).toBeNull();
  });

  it('halts when the loss for the day reaches the limit', () => {
    expect(haltReason({ ...base, status: 'filled_both', recent: ['filled_both'], realizedTodayUsd: -5 })).toMatch(/loss limit/i);
    expect(haltReason({ ...base, status: 'filled_both', recent: ['filled_both'], realizedTodayUsd: -4.99 })).toBeNull();
  });

  it('never halts a dry run for a leftover position or a loss: it trades nothing', () => {
    expect(haltReason({ ...base, mode: 'dry_run', status: 'simulated', recent: ['simulated'], realizedTodayUsd: -50 })).toBeNull();
  });
});

describe('utcDayStart', () => {
  it('is midnight UTC of the same day', () => {
    expect(utcDayStart(Date.UTC(2026, 9, 11, 15, 30, 12))).toBe(Date.UTC(2026, 9, 11));
    expect(utcDayStart(Date.UTC(2026, 9, 11))).toBe(Date.UTC(2026, 9, 11));
  });
});

describe('sumProfit and countSince', () => {
  const trades = [T(100, 'live', 2), T(200, 'live', -1.5), T(300, 'dry_run', 10), T(400, 'live', null), T(50, 'live', 100)];

  it('sums the profit of one mode since a time, counting an unknown result as zero', () => {
    expect(sumProfit(trades, 100, 'live')).toBeCloseTo(0.5, 9);
    expect(sumProfit(trades, 100, 'dry_run')).toBe(10);
    expect(sumProfit(trades, 500, 'live')).toBe(0);
  });

  it('counts the trades of one mode since a time', () => {
    expect(countSince(trades, 100, 'live')).toBe(3);
    expect(countSince(trades, 0, 'live')).toBe(4);
    expect(countSince(trades, 100, 'dry_run')).toBe(1);
  });
});
