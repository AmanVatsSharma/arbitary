import { modeDescription, modeLabel, skipLabel, skipLines, statusLabel, statusTone, summarizeToday } from './trader-format';

describe('modeLabel and modeDescription', () => {
  it('names the three modes plainly', () => {
    expect(modeLabel('off')).toBe('Off');
    expect(modeLabel('dry_run')).toBe('Dry run');
    expect(modeLabel('live')).toBe('Live');
  });

  it('says what each mode does, and that live sends real orders and dry run sends none', () => {
    expect(modeDescription('off')).toMatch(/nothing/i);
    expect(modeDescription('dry_run')).toMatch(/no order is sent/i);
    expect(modeDescription('live')).toMatch(/real orders/i);
  });
});

describe('skipLabel and skipLines', () => {
  it('has a plain sentence for every reason it can skip a gap', () => {
    for (const r of ['exchange_not_allowed', 'symbol_blocked', 'symbol_not_allowed', 'cooldown', 'rate_limit', 'daily_loss', 'books_unavailable', 'below_min_net', 'below_min_profit', 'not_enabled', 'not_fundable', 'order_limit', 'gap_already_traded'] as const) {
      expect(skipLabel(r).length).toBeGreaterThan(10);
    }
  });

  it('lists the reasons most common first, with their counts, and drops empty ones', () => {
    const lines = skipLines({ cooldown: 2, below_min_profit: 40, not_fundable: 7, rate_limit: 0 });
    expect(lines.map((l) => l.reason)).toEqual(['below_min_profit', 'not_fundable', 'cooldown']);
    expect(lines[0]).toMatchObject({ count: 40, label: expect.stringMatching(/profit/i) });
  });

  it('is empty when nothing was skipped', () => {
    expect(skipLines({})).toEqual([]);
  });
});

describe('statusLabel and statusTone', () => {
  it('labels every status a trade can end in, and calls a clean fill good and a leftover or error bad', () => {
    expect(statusLabel('simulated')).toBe('Simulated');
    expect(statusLabel('filled_both')).toBe('Both legs filled');
    expect(statusLabel('exposed')).toMatch(/left over/i);
    expect(statusTone('filled_both')).toBe('buy');
    expect(statusTone('simulated')).toBe('accent');
    expect(statusTone('exposed')).toBe('sell');
    expect(statusTone('error')).toBe('sell');
    expect(statusTone('exposed_dust')).toBe('warn');
    expect(statusTone('none')).toBe('neutral');
  });
});

describe('summarizeToday', () => {
  const rows = [
    { mode: 'dry_run' as const, trades: 4, wins: 3, profitUsd: 1.234, feesAssumedUsd: null, avgLatencyMs: null },
    { mode: 'live' as const, trades: 2, wins: 1, profitUsd: -0.4, feesAssumedUsd: null, avgLatencyMs: 512.4 },
  ];

  it('picks the row of a mode with its win rate', () => {
    expect(summarizeToday(rows, 'dry_run')).toEqual({ trades: 4, profitUsd: 1.234, winRatePct: 75, avgLatencyMs: null });
    expect(summarizeToday(rows, 'live')).toEqual({ trades: 2, profitUsd: -0.4, winRatePct: 50, avgLatencyMs: 512.4 });
  });

  it('is zeros, with no win rate, for a mode with no trades', () => {
    expect(summarizeToday([], 'live')).toEqual({ trades: 0, profitUsd: 0, winRatePct: null, avgLatencyMs: null });
  });
});
