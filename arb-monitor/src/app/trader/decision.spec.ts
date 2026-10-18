import type { ExchangeType, ScanOpportunity, TraderSettings } from '@arb-monitor/shared-types';
import { decide, LIVE_HARD_CAP_USD, type DecisionContext } from './decision';
import { defaultSettings } from './settings';

type Level = [number, number];

const opp = (over: Partial<ScanOpportunity> = {}): ScanOpportunity => ({
  symbol: 'XYZUSDT', base: 'XYZ', buyExchange: 'kucoin', sellExchange: 'mexc', buyAsk: 100, sellBid: 100.6, grossBps: 60, netBps: 45, feeBps: 15,
  buyVolume24hUsd: 5e6, sellVolume24hUsd: 5e6, worstAgeMs: 800, flags: [], ...over,
});

const books = { asks: [[100.0, 5], [100.2, 10]] as Level[], bids: [[100.6, 4], [100.3, 6]] as Level[] };
const FEES: Record<ExchangeType, number> = { binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 };

function ctx(over: Partial<DecisionContext> = {}, trader: Partial<TraderSettings> = {}): DecisionContext {
  return {
    now: 1_000_000,
    settings: { ...defaultSettings().trader, maxNotionalUsd: 1000, ...trader },
    feeBps: FEES,
    lastTradeAt: undefined,
    gapNeedsReset: false,
    tradesLastHour: 0,
    realizedTodayUsd: 0,
    funding: null,
    venuesReady: true,
    legLimitUsd: null,
    ...over,
  };
}

describe('decide: trading', () => {
  it('trades a gap that is still profitable on the fresh books, sized by walking them', () => {
    const d = decide(opp(), books, ctx());
    expect(d.action).toBe('trade');
    if (d.action === 'trade') {
      // 4 units against 100.6, 1 against 100.3 (see depth.spec): 5 units, $500, 1.94865 profit
      expect(d.qty).toBeCloseTo(5, 9);
      expect(d.notionalUsd).toBeCloseTo(500, 9);
      expect(d.expectedProfitUsd).toBeCloseTo(1.94865, 9);
      expect(d.avgBuy).toBeCloseTo(100, 9);
      expect(d.avgSell).toBeCloseTo(100.54, 9);
      // implied net at that size: (100.54 * 0.9995 - 100 * 1.001) / 100 = 38.97 bps
      expect(d.expectedNetBps).toBeCloseTo(38.97, 1);
    }
  });

  it('never uses more than the notional limit', () => {
    const d = decide(opp(), books, ctx({}, { maxNotionalUsd: 250 }));
    expect(d.action === 'trade' && d.notionalUsd).toBeCloseTo(250, 9);
    expect(d.action === 'trade' && d.qty).toBeCloseTo(2.5, 9);
  });

  it('never goes above the hard cap, whatever the setting says', () => {
    const deep = { asks: [[100, 1000] as Level], bids: [[101, 1000] as Level] };
    const d = decide(opp(), deep, ctx({}, { maxNotionalUsd: 10_000 }));
    expect(d.action === 'trade' && d.notionalUsd).toBeCloseTo(LIVE_HARD_CAP_USD, 6);
    expect(LIVE_HARD_CAP_USD).toBe(1000);
  });

  it('is limited by what the two accounts can fund: the USDT to buy and the coins to sell', () => {
    const byUsdt = decide(opp(), books, ctx({ funding: { usdtFree: 100, baseFree: 50 } }));
    expect(byUsdt.action).toBe('trade');
    expect(byUsdt.action === 'trade' && byUsdt.notionalUsd).toBeLessThanOrEqual(100);
    const byCoins = decide(opp(), books, ctx({ funding: { usdtFree: 10_000, baseFree: 1 } }));
    expect(byCoins.action === 'trade' && byCoins.qty).toBeCloseTo(1, 6);
  });

  it('does not limit the size by the accounts when funding was not checked (null)', () => {
    expect(decide(opp(), books, ctx({ funding: null })).action).toBe('trade');
  });

  it('keeps each leg inside the order limit, sizing the buy so that the dearer sell leg fits too', () => {
    const d = decide(opp(), books, ctx({ legLimitUsd: 100 }));
    expect(d.action).toBe('trade');
    if (d.action === 'trade') {
      expect(d.notionalUsd).toBeCloseTo(100 * (100 / 100.6) * 0.995, 6);
      expect(d.notionalUsd).toBeLessThan(100); // the buy leg
      expect(d.qty * 100.6).toBeLessThanOrEqual(100); // the sell leg, at the bid
    }
  });

  it('takes the smallest of the notional setting, the accounts and the order limit', () => {
    const d = decide(opp(), books, ctx({ legLimitUsd: 300, funding: { usdtFree: 10_000, baseFree: 1 } }));
    expect(d.action === 'trade' && d.qty).toBeCloseTo(1, 6); // one coin to sell is the tightest
    const e = decide(opp(), books, ctx({ legLimitUsd: 60, funding: { usdtFree: 10_000, baseFree: 50 } }, { maxNotionalUsd: 500 }));
    expect(e.action === 'trade' && e.notionalUsd).toBeLessThan(60); // the order limit is the tightest
  });
});

describe('decide: skipping, with the reason', () => {
  const skip = (d: ReturnType<typeof decide>) => (d.action === 'skip' ? d.reason : 'TRADED');

  it('skips an exchange that is not allowed, a blocked symbol, and a symbol not on a non-empty allow list', () => {
    expect(skip(decide(opp(), books, ctx({}, { allowedExchanges: ['binance', 'okx'] })))).toBe('exchange_not_allowed');
    expect(skip(decide(opp(), books, ctx({}, { blockSymbols: ['XYZUSDT'] })))).toBe('symbol_blocked');
    expect(skip(decide(opp(), books, ctx({}, { allowSymbols: ['ABCUSDT'] })))).toBe('symbol_not_allowed');
    expect(skip(decide(opp(), books, ctx({}, { allowSymbols: ['XYZUSDT'] })))).toBe('TRADED');
  });

  it('skips when an exchange cannot place orders right now', () => {
    expect(skip(decide(opp(), books, ctx({ venuesReady: false })))).toBe('not_enabled');
  });

  it('skips after the daily loss limit, the hourly trade limit, a cooldown, or a gap already traded', () => {
    expect(skip(decide(opp(), books, ctx({ realizedTodayUsd: -5 })))).toBe('daily_loss');
    expect(skip(decide(opp(), books, ctx({ tradesLastHour: 20 })))).toBe('rate_limit');
    expect(skip(decide(opp(), books, ctx({ lastTradeAt: 1_000_000 - 30_000 })))).toBe('cooldown'); // default cooldown is 60 s
    expect(skip(decide(opp(), books, ctx({ lastTradeAt: 1_000_000 - 61_000 })))).toBe('TRADED');
    expect(skip(decide(opp(), books, ctx({ gapNeedsReset: true })))).toBe('gap_already_traded');
  });

  it('skips when the fresh books could not be read', () => {
    expect(skip(decide(opp(), null, ctx()))).toBe('books_unavailable');
  });

  it('skips when the books no longer give a profit at any size, or less than the minimum gap or profit', () => {
    const closed = { asks: [[100, 5] as Level], bids: [[100.05, 5] as Level] }; // 5 bps against 15 bps of fees
    expect(skip(decide(opp(), closed, ctx()))).toBe('below_min_net');
    expect(skip(decide(opp(), books, ctx({}, { minNetBps: 60 })))).toBe('below_min_net');
    expect(skip(decide(opp(), books, ctx({}, { minProfitUsd: 5 })))).toBe('below_min_profit');
  });

  it('skips when an account cannot fund even a small trade', () => {
    expect(skip(decide(opp(), books, ctx({ funding: { usdtFree: 0.5, baseFree: 100 } })))).toBe('not_fundable');
    expect(skip(decide(opp(), books, ctx({ funding: { usdtFree: 1000, baseFree: 0 } })))).toBe('not_fundable');
  });

  it('skips when the order limits leave no room for a trade (a day nearly used up, or a tiny per-order limit)', () => {
    expect(skip(decide(opp(), books, ctx({ legLimitUsd: 0.5 })))).toBe('order_limit');
    expect(skip(decide(opp(), books, ctx({ legLimitUsd: 0 })))).toBe('order_limit');
  });

  it('checks the cheap rules first: a blocked symbol is reported as blocked even in a cooldown', () => {
    expect(skip(decide(opp(), books, ctx({ lastTradeAt: 1_000_000 - 1000 }, { blockSymbols: ['XYZUSDT'] })))).toBe('symbol_blocked');
  });
});
