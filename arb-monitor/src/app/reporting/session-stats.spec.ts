import { buildSessionStats } from './session-stats';

const counts = { placed: 5, filled: 3, cancelled: 1, failed: 2, firstAt: '2026-10-01T10:00:00.000Z' };
const dayStart = new Date('2026-10-03T00:00:00Z');

describe('buildSessionStats', () => {
  it('uses the ledger counts and only real fields', () => {
    const stats = buildSessionStats(counts, [], dayStart);
    expect(stats).toEqual({
      startedAt: '2026-10-01T10:00:00.000Z',
      ordersPlaced: 5, ordersFilled: 3, ordersCancelled: 1, ordersFailed: 2,
      pnl: 0, dailyPnl: 0,
    });
    expect(stats).not.toHaveProperty('startingBalance');
    expect(stats).not.toHaveProperty('openPositions');
  });

  it('sums total P&L, and daily P&L only from the current window', () => {
    const history = [
      { netPnl: 10, timestamp: '2026-10-02T23:59:59.000Z' },
      { netPnl: 5, timestamp: '2026-10-03T00:00:00.000Z' },
      { netPnl: -2, timestamp: '2026-10-03T12:00:00.000Z' },
    ];
    const stats = buildSessionStats(counts, history, dayStart);
    expect(stats.pnl).toBe(13);
    expect(stats.dailyPnl).toBe(3);
  });

  it('has no start time and zero counts when nothing has happened', () => {
    const empty = { placed: 0, filled: 0, cancelled: 0, failed: 0, firstAt: null };
    expect(buildSessionStats(empty, [], dayStart)).toEqual({
      startedAt: null, ordersPlaced: 0, ordersFilled: 0, ordersCancelled: 0, ordersFailed: 0, pnl: 0, dailyPnl: 0,
    });
  });
});
