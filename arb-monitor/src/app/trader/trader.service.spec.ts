import { Logger } from '@nestjs/common';
import type { ExchangeType, PairResult, ScanOpportunity, TraderTrade } from '@arb-monitor/shared-types';
import { ArbitrageSettingsService } from './settings.service';
import { TraderNotReadyError, TraderService, type TraderOptions } from './trader.service';

beforeAll(() => Logger.overrideLogger(false));

type Level = [number, number];

const opp = (over: Partial<ScanOpportunity> = {}): ScanOpportunity => ({
  symbol: 'XYZUSDT', base: 'XYZ', buyExchange: 'kucoin', sellExchange: 'mexc', buyAsk: 100, sellBid: 100.6, grossBps: 60, netBps: 45, feeBps: 15,
  buyVolume24hUsd: 5e6, sellVolume24hUsd: 5e6, worstAgeMs: 800, flags: [], ...over,
});

const BOOKS: Record<string, { asks: Level[]; bids: Level[] }> = {
  kucoin: { asks: [[100.0, 5], [100.2, 10]], bids: [[99.9, 5]] },
  mexc: { asks: [[100.7, 5]], bids: [[100.6, 4], [100.3, 6]] },
};

const filled = (over: Partial<PairResult> = {}): PairResult => ({
  outcome: 'filled_both', policy: 'auto_close', symbol: 'XYZUSDT', expectedNetBps: 39,
  legs: {
    buy: { exchange: 'kucoin', side: 'buy', state: 'filled', filledSize: 5, avgFillPrice: 100, orderId: 'b1' },
    sell: { exchange: 'mexc', side: 'sell', state: 'filled', filledSize: 5, avgFillPrice: 100.54, orderId: 's1' },
  },
  ...over,
});

function make(over: Partial<TraderOptions> = {}, items: ScanOpportunity[] = [opp()]) {
  const clock = { t: 10_000_000_000 };
  const state = {
    items,
    ready: true,
    balances: [{ asset: 'USDT', free: 10_000, locked: 0 }, { asset: 'XYZ', free: 1000, locked: 0 }],
    // Roomy order limits by default, so the tests that are not about them do not meet them.
    limits: { maxOrderUsd: 1_000_000, maxDailyUsd: 10_000_000 },
    spentToday: 0,
    rtts: [{ exchange: 'kucoin', latencyMs: 40 }, { exchange: 'mexc', latencyMs: 85 }] as Array<{ exchange: string; latencyMs: number }>,
    /** The books a fresh read (after the simulated order delay) returns, when they differ from the ones the decision saw. */
    afterDelay: null as Record<string, { asks: Level[]; bids: Level[] }> | null,
    freshFails: false,
    freshStale: false,
  };
  const sleeps: number[] = [];
  const scanner = { opportunities: jest.fn(() => ({ at: clock.t, symbolsScanned: 1, profitableNow: 1, items: state.items })) };
  const marketData = {
    depth: jest.fn(async (p: { exchange: ExchangeType; fresh?: boolean }) => {
      if (p.fresh && state.freshFails) throw new Error('429');
      const b = (p.fresh ? state.afterDelay?.[p.exchange] : undefined) ?? BOOKS[p.exchange];
      if (!b) throw new Error('no book');
      return { ...b, at: clock.t, stale: !!(p.fresh && state.freshStale) };
    }),
  };
  const limits = { get: jest.fn(async () => state.limits) };
  const latency = { getLatest: jest.fn(() => state.rtts) };
  const execution = { placePair: jest.fn(async (_input: Record<string, unknown>, _ctx: unknown) => filled()) };
  const registry = {
    isEnabled: jest.fn((_e: ExchangeType) => state.ready),
    get: jest.fn((_e: ExchangeType) => ({ isConfigured: state.ready, getAccountBalance: async () => state.balances })),
  };
  const sdb = { query: jest.fn(async () => ({ rows: [] })), queryStrict: jest.fn(async () => ({ rows: [] })) };
  const settings = new ArbitrageSettingsService(sdb as never);
  // The defaults are cautious ($100 a trade); these tests use depth worth $500, so give them room.
  (settings as unknown as { current: { trader: { maxNotionalUsd: number } } }).current.trader.maxNotionalUsd = 1000;
  const saved: TraderTrade[] = [];
  const db = {
    saveTrade: jest.fn(async (t: TraderTrade) => void saved.push({ ...t })),
    loadTrades: jest.fn(async () => [] as TraderTrade[]),
    tradeSummary: jest.fn(async () => ({ windowHours: 24, rows: [], bySymbol: [] })),
    dailyNotionalSince: jest.fn(async () => state.spentToday),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const svc = new TraderService(scanner as never, marketData as never, execution as never, registry as never, settings, db as never, audit as never, limits as never, latency as never, {
    now: () => clock.t,
    intervalMs: 2000,
    allowed: true,
    sleep: async (ms: number) => void sleeps.push(ms),
    ...over,
  });
  return { svc, clock, state, scanner, marketData, execution, registry, settings, db, audit, saved, limits, latency, sleeps };
}

describe('TraderService: off', () => {
  it('does nothing while off, and starts off', async () => {
    const { svc, scanner, execution } = make();
    expect(svc.state().mode).toBe('off');
    await svc.tick();
    expect(scanner.opportunities).not.toHaveBeenCalled();
    expect(execution.placePair).not.toHaveBeenCalled();
  });
});

describe('TraderService: dry run', () => {
  it('makes the same decision live would and records a simulated trade, sending nothing', async () => {
    const { svc, execution, db, saved, sleeps } = make();
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(execution.placePair).not.toHaveBeenCalled();
    expect(saved).toHaveLength(1);
    // the simulated order delay is the slower exchange's measured round trip (MEXC 85 ms) plus 200 ms of live's checks
    expect(saved[0]).toMatchObject({ mode: 'dry_run', symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', status: 'simulated', latencyMs: 285, buyOrderId: null });
    expect(sleeps).toEqual([285]);
    expect(saved[0].note).toMatch(/simulated, not sent/i);
    expect(saved[0].qty).toBeCloseTo(5, 6);
    expect(saved[0].expectedProfitUsd).toBeGreaterThan(0);
    // the books did not move during the delay here, so what it made equals what the decision expected
    expect(saved[0].realizedProfitUsd).toBeCloseTo(saved[0].expectedProfitUsd, 9);
    expect(db.saveTrade).toHaveBeenCalledTimes(1);
    expect(svc.state().counters).toMatchObject({ considered: 1, traded: 1 });
  });

  it('trades a gap once: its books were used, so it must close and reopen before it trades again', async () => {
    const { svc, clock, state, saved } = make();
    await svc.setMode('dry_run', null);
    await svc.tick();
    clock.t += 120_000; // well past the cooldown
    await svc.tick();
    expect(saved).toHaveLength(1);
    expect(svc.state().counters.skipped.gap_already_traded).toBe(1);

    state.items = []; // the gap closes
    await svc.tick();
    state.items = [opp()]; // and reopens
    clock.t += 1000;
    await svc.tick();
    expect(saved).toHaveLength(2);
  });

  it('counts why it did not trade: a blocked symbol, an exchange not allowed, books that could not be read', async () => {
    const a = make();
    await a.settings.update({ trader: { blockSymbols: ['XYZUSDT'] } });
    await a.svc.setMode('dry_run', null);
    await a.svc.tick();
    expect(a.svc.state().counters.skipped.symbol_blocked).toBe(1);
    expect(a.marketData.depth).not.toHaveBeenCalled(); // the cheap rules ran first: no books were fetched

    const b = make();
    await b.settings.update({ trader: { allowedExchanges: ['binance', 'okx'] } });
    await b.svc.setMode('dry_run', null);
    await b.svc.tick();
    expect(b.svc.state().counters.skipped.exchange_not_allowed).toBe(1);

    const c = make();
    c.marketData.depth.mockRejectedValue(new Error('429'));
    await c.svc.setMode('dry_run', null);
    await c.svc.tick();
    expect(c.svc.state().counters.skipped.books_unavailable).toBe(1);
    expect(c.svc.state().lastDecision).toMatchObject({ symbol: 'XYZUSDT', action: 'skip' });
  });

  it('skips a gap that is no longer profitable at the size the fresh books allow', async () => {
    const { svc, marketData, saved } = make();
    marketData.depth.mockImplementation(async () => ({ asks: [[100, 5]] as Level[], bids: [[100.02, 5]] as Level[], at: 1, stale: false }));
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(0);
    expect(svc.state().counters.skipped.below_min_net).toBe(1);
  });

  it('respects the hourly limit', async () => {
    const { svc, settings, clock, state, saved } = make();
    await settings.update({ trader: { maxTradesPerHour: 1, cooldownSec: 0 } });
    await svc.setMode('dry_run', null);
    await svc.tick();
    state.items = [];
    await svc.tick();
    state.items = [opp()];
    clock.t += 1000;
    await svc.tick();
    expect(saved).toHaveLength(1);
    expect(svc.state().counters.skipped.rate_limit).toBe(1);
  });
});

describe('TraderService: a dry run is held to what live is held to', () => {
  it('trades nothing when the accounts hold only USDT: it cannot sell coins nobody holds, and says not_fundable', async () => {
    const { svc, state, saved } = make();
    state.balances = [{ asset: 'USDT', free: 10_000, locked: 0 }];
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(0);
    expect(svc.state().counters.skipped.not_fundable).toBe(1);
  });

  it('does not simulate a route on an exchange that cannot place orders', async () => {
    const { svc, state, saved, marketData } = make();
    state.ready = false;
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(0);
    expect(svc.state().counters.skipped.not_enabled).toBe(1);
    expect(marketData.depth).not.toHaveBeenCalled();
  });

  it('uses up the accounts as it trades: once the coins are sold in the simulation, the same route cannot trade again', async () => {
    const { svc, state, settings, saved } = make();
    state.balances = [{ asset: 'USDT', free: 10_000, locked: 0 }, { asset: 'XYZ', free: 5, locked: 0 }]; // exactly the 5 coins one trade sells
    await settings.update({ trader: { cooldownSec: 0 } });
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(1);
    state.items = []; // the gap closes
    await svc.tick();
    state.items = [opp()]; // and reopens, but there is nothing left to sell
    await svc.tick();
    expect(saved).toHaveLength(1);
    expect(svc.state().counters.skipped.not_fundable).toBe(1);
  });

  it('starts from the real balances again when it is armed again', async () => {
    const { svc, state, settings, saved } = make();
    state.balances = [{ asset: 'USDT', free: 10_000, locked: 0 }, { asset: 'XYZ', free: 5, locked: 0 }];
    await settings.update({ trader: { cooldownSec: 0 } });
    await svc.setMode('dry_run', null);
    await svc.tick();
    await svc.halt('Stopped.');
    await svc.setMode('dry_run', null); // re-armed: the simulated sale is forgotten
    await svc.tick();
    expect(saved).toHaveLength(2);
  });

  it('records the loss when the gap closes during the order delay: the result is not the forecast', async () => {
    const { svc, state, marketData, saved } = make();
    state.afterDelay = { kucoin: { asks: [[100, 5]], bids: [[99.9, 5]] }, mexc: { asks: [[100.1, 5]], bids: [[99.9, 5]] } };
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(1);
    expect(saved[0].expectedProfitUsd).toBeCloseTo(1.94865, 9); // what the books promised when it decided
    expect(saved[0].realizedProfitUsd).toBeCloseTo(5 * (99.9 * 0.9995 - 100 * 1.001), 9); // buy 5 at 100, sell 5 at 99.9
    expect(saved[0].realizedProfitUsd as number).toBeLessThan(0);
    expect(saved[0].status).toBe('simulated');
    expect(saved[0].note).toMatch(/bps after fees when decided and -\d/);
    // the second read of both books went past the cache
    expect(marketData.depth.mock.calls.filter(([p]) => (p as { fresh?: boolean }).fresh === true)).toHaveLength(2);
  });

  it('records a leftover as a position, not a profit, when the books thinned out during the delay', async () => {
    const { svc, state, saved } = make();
    state.afterDelay = { kucoin: { asks: [[100, 5]], bids: [] }, mexc: { asks: [], bids: [[100.6, 2]] } }; // only 2 of 5 coins can be sold
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved[0].status).toBe('exposed');
    expect(saved[0].realizedProfitUsd).toBeCloseTo(2 * 100.6 * 0.9995 - 2 * 100 * 1.001, 9); // only what both legs filled
    expect(saved[0].note).toMatch(/more bought than sold; the leftover is not valued/);
    expect(svc.state().mode).toBe('dry_run'); // a dry run has nothing to protect: it does not halt
  });

  it('records nothing when the books cannot be read again after the delay, or only a stale copy of them can', async () => {
    const a = make();
    a.state.freshFails = true;
    await a.svc.setMode('dry_run', null);
    await a.svc.tick();
    expect(a.saved).toHaveLength(0);
    expect(a.svc.state().counters).toMatchObject({ traded: 0, skipped: { books_unavailable: 1 } });

    const b = make();
    b.state.freshStale = true; // the exchange failed and the cache answered with an old copy: an order would not have met that
    await b.svc.setMode('dry_run', null);
    await b.svc.tick();
    expect(b.saved).toHaveLength(0);
    expect(b.svc.state().counters.skipped.books_unavailable).toBe(1);
  });

  it('records nothing when Stop is pressed while it waits out the order delay', async () => {
    const stopOnWait: { svc?: TraderService } = {};
    const { svc, saved } = make({ sleep: async () => void (await stopOnWait.svc?.halt('Stopped by you.')) });
    stopOnWait.svc = svc;
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(0);
    expect(svc.state().mode).toBe('off');
  });

  it('assumes a round trip for an exchange the latency probe has not answered, and says it is assumed', async () => {
    const { svc, state, saved, sleeps } = make();
    state.rtts = [{ exchange: 'kucoin', latencyMs: -1 }]; // MEXC absent, KuCoin not measured yet
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(sleeps).toEqual([350]); // 150 assumed + 200
    expect(saved[0].latencyMs).toBe(350);
    expect(saved[0].note).toMatch(/assumed round trip of 150 ms/);
  });

  it('sizes to the per-order limit, and the day budget counts both legs of every simulated trade', async () => {
    const { svc, state, settings, saved } = make();
    state.limits = { maxOrderUsd: 100, maxDailyUsd: 250 };
    await settings.update({ trader: { cooldownSec: 0 } });
    await svc.setMode('dry_run', null);
    const again = async () => {
      state.items = [];
      await svc.tick();
      state.items = [opp()];
      await svc.tick();
    };
    await svc.tick();
    await again();
    await again();
    // 1st: a 100 per-leg limit (the sell leg is dearer, so the buy is a little under). 2nd: the rest of the day, split over two legs.
    expect(saved).toHaveLength(2);
    expect(saved[0].notionalUsd).toBeCloseTo(100 * (100 / 100.6) * 0.995, 4);
    expect(saved[1].notionalUsd).toBeCloseTo(((250 - 2 * saved[0].notionalUsd) / 2) * (100 / 100.6) * 0.995, 4);
    expect(saved[1].notionalUsd).toBeLessThan(saved[0].notionalUsd);
    // 3rd: under 1 USDT is left, which is no trade
    expect(svc.state().counters.skipped.order_limit).toBe(1);
  });

  it('counts what was really spent today (orders already placed) against the same budget', async () => {
    const { svc, state, saved } = make();
    state.limits = { maxOrderUsd: 100, maxDailyUsd: 250 };
    state.spentToday = 248; // real orders already used almost all of it
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(saved).toHaveLength(0);
    expect(svc.state().counters.skipped.order_limit).toBe(1);
  });

  it('trades nothing, in either mode, when the order limits cannot be read (it fails closed like the guardrail)', async () => {
    const dry = make();
    dry.limits.get.mockRejectedValue(new Error('database unavailable'));
    await dry.svc.setMode('dry_run', null);
    await dry.svc.tick();
    expect(dry.saved).toHaveLength(0);
    expect(dry.svc.state().counters.considered).toBe(0);

    const live = make();
    await live.svc.setMode('live', null);
    live.limits.get.mockRejectedValue(new Error('database unavailable'));
    await live.svc.tick();
    expect(live.execution.placePair).not.toHaveBeenCalled();
  });
});

describe('TraderService: live', () => {
  it('never sends a pair bigger than the order limit would allow, which the guardrail would only refuse', async () => {
    const { svc, state, execution } = make();
    state.limits = { maxOrderUsd: 100, maxDailyUsd: 1000 };
    await svc.setMode('live', null);
    await svc.tick();
    expect(execution.placePair).toHaveBeenCalledTimes(1);
    const [input] = execution.placePair.mock.calls[0];
    expect((input.size as number) * 100.6).toBeLessThanOrEqual(100); // the dearer, sell leg fits under the per-order limit
  });

  it('sends the pair through the guarded two-leg path with the automatic close, and records the real result', async () => {
    const { svc, execution, saved, audit } = make();
    await svc.setMode('live', '203.0.113.9');
    await svc.tick();
    expect(execution.placePair).toHaveBeenCalledTimes(1);
    const [input] = execution.placePair.mock.calls[0];
    expect(input).toMatchObject({ symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', ifOneLegFails: 'auto_close' });
    expect(input.size).toBeCloseTo(5, 6);
    expect(input.acceptNegativeEdge).not.toBe(true);
    expect(execution.placePair.mock.calls[0][1]).toEqual({ ip: null, source: 'trader' }); // so the history can tell its orders from typed ones
    expect(saved[0]).toMatchObject({ mode: 'live', status: 'filled_both', buyOrderId: 'b1', sellOrderId: 's1' });
    expect(saved[0].realizedProfitUsd).toBeCloseTo(5 * (100.54 * 0.9995 - 100 * 1.001), 9);
    expect(saved[0].latencyMs).not.toBeNull();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'trader.trade', outcome: 'ok' }));
  });

  it('sends nothing when the stop button is pressed while a pass is already reading the books', async () => {
    const { svc, marketData, execution, saved } = make();
    await svc.setMode('live', null);
    const original = marketData.depth.getMockImplementation() as (p: { exchange: ExchangeType }) => Promise<unknown>;
    marketData.depth.mockImplementation(async (p: { exchange: ExchangeType }) => {
      await svc.halt('Stopped by you.'); // the user clicks Stop while the books are being read
      return original(p) as never;
    });
    await svc.tick();
    expect(execution.placePair).not.toHaveBeenCalled();
    expect(saved).toHaveLength(0);
    expect(svc.state().mode).toBe('off');
  });

  it('does not send a live order when the mode was switched to dry run while the pass was running', async () => {
    const { svc, marketData, execution, saved } = make();
    await svc.setMode('live', null);
    const original = marketData.depth.getMockImplementation() as (p: { exchange: ExchangeType }) => Promise<unknown>;
    marketData.depth.mockImplementation(async (p: { exchange: ExchangeType }) => {
      await svc.setMode('dry_run', null);
      return original(p) as never;
    });
    await svc.tick();
    expect(execution.placePair).not.toHaveBeenCalled();
    expect(saved.filter((t) => t.mode === 'live')).toHaveLength(0);
  });

  it('sends nothing when an exchange cannot place orders, and says so', async () => {
    const { svc, state, execution } = make();
    state.ready = false;
    await expect(svc.setMode('live', null)).rejects.toBeInstanceOf(TraderNotReadyError); // needs two ready exchanges
    // dry run is allowed, live is not: force live through the settings to prove the tick itself also refuses
    await svc['settings'].setMode('live');
    await svc.tick();
    expect(execution.placePair).not.toHaveBeenCalled();
    expect(svc.state().counters.skipped.not_enabled).toBe(1);
  });

  it('sizes the trade to what the two accounts can fund, and skips when they cannot fund one', async () => {
    const a = make();
    a.state.balances = [{ asset: 'USDT', free: 10_000, locked: 0 }, { asset: 'XYZ', free: 1, locked: 0 }];
    await a.svc.setMode('live', null);
    await a.svc.tick();
    expect(a.execution.placePair.mock.calls[0][0].size).toBeCloseTo(1, 6); // only one coin to sell

    const b = make();
    b.state.balances = [{ asset: 'USDT', free: 10_000, locked: 0 }];
    await b.svc.setMode('live', null);
    await b.svc.tick();
    expect(b.execution.placePair).not.toHaveBeenCalled();
    expect(b.svc.state().counters.skipped.not_fundable).toBe(1);
  });

  it('stops itself at once when a trade leaves a position that is not flat', async () => {
    const { svc, execution, audit } = make();
    execution.placePair.mockResolvedValue(
      filled({
        outcome: 'exposed',
        legs: {
          buy: { exchange: 'kucoin', side: 'buy', state: 'filled', filledSize: 5, avgFillPrice: 100, orderId: 'b1' },
          sell: { exchange: 'mexc', side: 'sell', state: 'failed', filledSize: 0, error: { code: 'exchange_rejected', message: 'Insufficient balance' } },
        },
        exposure: { uncertain: false, description: 'You bought 5 XYZ more than you sold.', close: { exchange: 'kucoin', side: 'sell', size: 5 } },
        autoClose: { sent: false, error: { code: 'x', message: 'refused' } },
      }),
    );
    await svc.setMode('live', null);
    await svc.tick();
    const s = svc.state();
    expect(s.mode).toBe('off');
    expect(s.haltedReason).toMatch(/position/i);
    expect(s.haltedAt).not.toBeNull();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'trader.halt' }));
  });

  it('treats a refused pair as a failed attempt, and halts after three in a row but not after two', async () => {
    const { svc, execution, clock, state } = make();
    execution.placePair.mockRejectedValue(Object.assign(new Error('Order limits exceeded'), { response: { code: 'order_limits_exceeded', message: 'Over the daily limit' } }));
    await svc['settings'].update({ trader: { cooldownSec: 0 } });
    await svc.setMode('live', null);
    for (let i = 0; i < 2; i++) {
      await svc.tick();
      state.items = [];
      await svc.tick();
      state.items = [opp()];
      clock.t += 1000;
    }
    expect(svc.state().mode).toBe('live');
    await svc.tick();
    expect(svc.state().mode).toBe('off');
    expect(svc.state().haltedReason).toMatch(/three/i);
  });

  it('stops itself when the loss for the day reaches the limit', async () => {
    const { svc, execution } = make();
    await svc['settings'].update({ trader: { maxDailyLossUsd: 0.5 } });
    execution.placePair.mockResolvedValue(
      filled({
        legs: {
          buy: { exchange: 'kucoin', side: 'buy', state: 'filled', filledSize: 5, avgFillPrice: 100, orderId: 'b1' },
          sell: { exchange: 'mexc', side: 'sell', state: 'filled', filledSize: 5, avgFillPrice: 99.0, orderId: 's1' }, // the market moved: a loss
        },
      }),
    );
    await svc.setMode('live', null);
    await svc.tick();
    expect(svc.state().mode).toBe('off');
    expect(svc.state().haltedReason).toMatch(/loss limit/i);
  });
});

describe('TraderService: arming and state', () => {
  it('will not arm when the server owner has switched the trader off for good', async () => {
    const { svc } = make({ allowed: false });
    await expect(svc.setMode('dry_run', null)).rejects.toThrow(/switched off on this server/i);
    expect(svc.state().allowed).toBe(false);
    await expect(svc.setMode('off', null)).resolves.toBeUndefined(); // turning it off always works
  });

  it('clears an earlier halt and the counters when it is armed again, and remembers when', async () => {
    const { svc, clock } = make();
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(svc.state().counters.traded).toBe(1);
    await svc.halt('Because I said so.');
    expect(svc.state()).toMatchObject({ mode: 'off', haltedReason: 'Because I said so.' });
    clock.t += 5000;
    await svc.setMode('dry_run', null);
    expect(svc.state()).toMatchObject({ mode: 'dry_run', haltedReason: null, armedSince: clock.t });
    expect(svc.state().counters).toEqual({ considered: 0, traded: 0, skipped: {} });
  });

  it('reports which exchanges can place orders and how much USDT they hold, from what it last read', async () => {
    const { svc } = make();
    await svc.setMode('live', null); // reads the balances on the way
    const r = svc.state().readiness;
    expect(r.map((x) => x.exchange)).toEqual(['binance', 'okx', 'kucoin', 'mexc', 'bitget']);
    expect(r[2]).toMatchObject({ exchange: 'kucoin', enabled: true, connected: true });
  });

  it('lists its trades newest first, and counts the hour for the limit from what it loaded at start', async () => {
    const { svc, db, clock } = make();
    const old: TraderTrade = {
      id: 'old', mode: 'dry_run', at: clock.t - 600_000, symbol: 'A', buyExchange: 'okx', sellExchange: 'binance', qty: 1, notionalUsd: 10, expectedNetBps: 9, expectedProfitUsd: 0.1,
      realizedProfitUsd: 0.1, status: 'simulated', latencyMs: null, buyOrderId: null, sellOrderId: null, note: null,
    };
    db.loadTrades.mockResolvedValue([old]);
    await svc.onModuleInit();
    svc.onModuleDestroy();
    await svc.setMode('dry_run', null);
    expect(svc.state().tradesLastHour).toBe(1);
    const t = await svc.trades(10);
    expect(t.map((x) => x.id)).toEqual(['old']);
  });
});
