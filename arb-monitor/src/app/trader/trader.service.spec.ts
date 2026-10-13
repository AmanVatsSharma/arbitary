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
  const state = { items, ready: true, balances: [{ asset: 'USDT', free: 10_000, locked: 0 }, { asset: 'XYZ', free: 1000, locked: 0 }] };
  const scanner = { opportunities: jest.fn(() => ({ at: clock.t, symbolsScanned: 1, profitableNow: 1, items: state.items })) };
  const marketData = {
    depth: jest.fn(async (p: { exchange: ExchangeType }) => {
      const b = BOOKS[p.exchange];
      if (!b) throw new Error('no book');
      return { ...b, at: clock.t };
    }),
  };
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
  const db = { saveTrade: jest.fn(async (t: TraderTrade) => void saved.push({ ...t })), loadTrades: jest.fn(async () => [] as TraderTrade[]), tradeSummary: jest.fn(async () => ({ windowHours: 24, rows: [], bySymbol: [] })) };
  const audit = { record: jest.fn(async () => undefined) };
  const svc = new TraderService(scanner as never, marketData as never, execution as never, registry as never, settings, db as never, audit as never, {
    now: () => clock.t, intervalMs: 2000, allowed: true, ...over,
  });
  return { svc, clock, state, scanner, marketData, execution, registry, settings, db, audit, saved };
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
    const { svc, execution, db, saved } = make();
    await svc.setMode('dry_run', null);
    await svc.tick();
    expect(execution.placePair).not.toHaveBeenCalled();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ mode: 'dry_run', symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', status: 'simulated', latencyMs: null, buyOrderId: null });
    expect(saved[0].qty).toBeCloseTo(5, 6);
    expect(saved[0].expectedProfitUsd).toBeGreaterThan(0);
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
    marketData.depth.mockImplementation(async (p) => ({ asks: [[100, 5]] as Level[], bids: [[100.02, 5]] as Level[], at: 1, ...(p ? {} : {}) }));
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

describe('TraderService: live', () => {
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
