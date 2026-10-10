import type { ExchangeStatus } from '../hooks/useExchangeStatus';
import { defaultPair, describeLeg, outcomeHeadline, pairBody, pairPreview, pairPreviewFromPrices, pairProblems, POLICY_OPTIONS, tradableExchanges } from './pair-ui';

const status = (exchange: ExchangeStatus['exchange'], tradable: boolean): ExchangeStatus => ({
  exchange, label: exchange, connected: tradable, keyHint: null, verifiedAt: null, permissions: null,
  ordersEnabled: tradable, available: true, needsPassphrase: false, ready: { database: true, masterKey: true },
});
const NOW = 1_000_000;
const quote = (exchange: string, bid: number, ask: number, ageMs = 1000) => ({ exchange, symbol: 'BTCUSDT', bid, ask, last: bid, rttMs: 10, source: 'ws', receivedAt: NOW - ageMs });

describe('which exchanges can be paired', () => {
  it('lists only exchanges that are connected and have orders switched on', () => {
    const s = [status('binance', true), status('okx', false), status('kucoin', true), status('mexc', false)];
    expect(tradableExchanges(s)).toEqual(['binance', 'kucoin']);
    expect(tradableExchanges(null)).toEqual([]);
  });

  it('starts with two different exchanges, and nothing when fewer than two can trade', () => {
    expect(defaultPair(['binance', 'kucoin', 'mexc'])).toEqual({ buy: 'binance', sell: 'kucoin' });
    expect(defaultPair(['okx'])).toBeNull();
    expect(defaultPair([])).toBeNull();
  });
});

describe('pairPreview', () => {
  it('buys at the buy exchange ask and sells at the sell exchange bid, then charges both default fees', () => {
    const p = pairPreview([quote('okx', 59_990, 60_000), quote('binance', 60_200, 60_210)] as never, 'okx', 'binance', 0.01, NOW);
    expect(p.ready).toBe(true);
    expect(p.buyAsk).toBe(60_000);
    expect(p.sellBid).toBe(60_200);
    expect(p.grossBps).toBeCloseTo((200 / 60_000) * 1e4, 9);
    expect(p.netBps).toBeCloseTo((200 / 60_000) * 1e4 - 20, 9);
    expect(p.buyValueUsd).toBeCloseTo(600, 9);
    expect(p.grossUsd).toBeCloseTo(2, 9);
    expect(p.feesUsd).toBeCloseTo((600 * 10 + 602 * 10) / 1e4, 9);
    expect(p.netUsd).toBeCloseTo(2 - ((600 * 10 + 602 * 10) / 1e4), 9);
  });

  it('is not ready, and invents nothing, without a fresh price on both exchanges', () => {
    const stale = pairPreview([quote('okx', 1, 60_000, 60_000), quote('binance', 60_200, 60_210)] as never, 'okx', 'binance', 0.01, NOW);
    expect(stale.ready).toBe(false);
    expect(stale.netBps).toBeNull();
    expect(pairPreview([] as never, 'okx', 'binance', 0.01, NOW).ready).toBe(false);
    expect(pairPreview([quote('okx', 1, 60_000), quote('binance', 60_200, 60_210)] as never, 'okx', 'binance', 0, NOW).ready).toBe(false);
  });
});

describe('pairProblems', () => {
  const ready = pairPreview([quote('okx', 59_990, 60_000), quote('binance', 60_200, 60_210)] as never, 'okx', 'binance', 0.01, NOW);
  const base = {
    tradableCount: 2, buy: 'okx' as const, sell: 'binance' as const, symbol: 'BTCUSDT', allowedSymbols: ['BTCUSDT'],
    size: 0.01, preview: ready, maxOrderUsd: 1000, usdtOnBuy: 5000 as number | null, baseOnSell: 1 as number | null,
  };

  it('is empty when everything is in order', () => {
    expect(pairProblems(base)).toEqual([]);
  });

  it.each([
    ['fewer than two tradable exchanges', { tradableCount: 1 }, /two exchanges/i],
    ['the same exchange twice', { sell: 'okx' as const }, /different exchanges/i],
    ['a symbol that is not allowed', { symbol: 'ETHUSDT' }, /allowed list/i],
    ['no size', { size: 0 }, /size/i],
    ['no live prices', { preview: pairPreview([] as never, 'okx', 'binance', 0.01, NOW) }, /live price/i],
    ['a leg over the per-order limit', { maxOrderUsd: 500 }, /per-order limit/i],
    ['not enough USDT on the buy exchange', { usdtOnBuy: 100 }, /USDT on okx/i],
    ['not enough of the asset on the sell exchange', { baseOnSell: 0.001 }, /BTC on binance/i],
  ])('names the problem: %s', (_label, over, re) => {
    expect(pairProblems({ ...base, ...over }).join(' ')).toMatch(re);
  });

  it('does not block on a balance it does not know', () => {
    expect(pairProblems({ ...base, usdtOnBuy: null, baseOnSell: null })).toEqual([]);
  });
});

describe('pairBody', () => {
  it('builds the request, sending the first leg only for the sequential policy and the loss confirmation only when given', () => {
    const f = { buy: 'okx' as const, sell: 'binance' as const, symbol: 'BTCUSDT', size: 0.01, policy: 'show' as const, firstLeg: 'buy' as const, acceptNegativeEdge: false };
    expect(pairBody(f)).toEqual({ symbol: 'BTCUSDT', size: 0.01, buyExchange: 'okx', sellExchange: 'binance', ifOneLegFails: 'show' });
    expect(pairBody({ ...f, policy: 'sequential', firstLeg: 'sell', acceptNegativeEdge: true })).toEqual({
      symbol: 'BTCUSDT', size: 0.01, buyExchange: 'okx', sellExchange: 'binance', ifOneLegFails: 'sequential', firstLeg: 'sell', acceptNegativeEdge: true,
    });
  });
});

describe('policy options', () => {
  it('offers the three choices, with show first and the safest wording', () => {
    expect(POLICY_OPTIONS.map((o) => o.value)).toEqual(['show', 'auto_close', 'sequential']);
    expect(POLICY_OPTIONS[0].label).toMatch(/you decide/i);
    expect(POLICY_OPTIONS[1].description).toMatch(/market/i);
  });
});

describe('words for the result', () => {
  it('headlines each outcome plainly', () => {
    expect(outcomeHeadline('filled_both')).toBe('Both orders filled');
    expect(outcomeHeadline('none')).toBe('Nothing was bought or sold');
    expect(outcomeHeadline('exposed')).toBe('Only part of it went through');
  });

  it('describes a leg by what happened to it', () => {
    expect(describeLeg({ exchange: 'okx', side: 'buy', state: 'filled', filledSize: 0.01, avgFillPrice: 60_000 } as never)).toMatch(/Bought 0\.01 on OKX at/);
    expect(describeLeg({ exchange: 'binance', side: 'sell', state: 'failed', filledSize: 0, error: { code: 'exchange_rejected', message: 'Binance rejected the order: nope' } } as never)).toMatch(/Binance rejected the order/);
    expect(describeLeg({ exchange: 'binance', side: 'sell', state: 'unconfirmed', filledSize: 0 } as never)).toMatch(/did not confirm/i);
    expect(describeLeg({ exchange: 'binance', side: 'sell', state: 'not_sent', filledSize: 0 } as never)).toMatch(/not sent/i);
    expect(describeLeg({ exchange: 'okx', side: 'buy', state: 'open', filledSize: 0 } as never)).toMatch(/not filled yet|still open/i);
    expect(describeLeg({ exchange: 'okx', side: 'buy', state: 'partial', filledSize: 0.004 } as never)).toMatch(/Partly bought 0\.004 on OKX/);
  });
});

describe('pairPreviewFromPrices (any symbol, prices from any source)', () => {
  it('gives the same result as the quote-based preview for the same prices', () => {
    const fromQuotes = pairPreview([quote('okx', 59_990, 60_000), quote('binance', 60_200, 60_210)] as never, 'okx', 'binance', 0.01, NOW);
    expect(pairPreviewFromPrices(60_000, 60_200, 'okx', 'binance', 0.01)).toEqual(fromQuotes);
  });

  it('is not ready, and invents nothing, when either price is missing or the size is not positive', () => {
    expect(pairPreviewFromPrices(null, 60_200, 'okx', 'binance', 0.01)).toMatchObject({ ready: false, buyAsk: null, sellBid: 60_200, netBps: null });
    expect(pairPreviewFromPrices(60_000, null, 'okx', 'binance', 0.01)).toMatchObject({ ready: false, sellBid: null });
    expect(pairPreviewFromPrices(60_000, 60_200, 'okx', 'binance', 0).ready).toBe(false);
  });

  it('works for a cheap coin, where prices are far below one dollar', () => {
    const p = pairPreviewFromPrices(0.0966, 0.0968, 'mexc', 'kucoin', 1000);
    expect(p.ready).toBe(true);
    expect(p.grossUsd).toBeCloseTo(0.2, 9);
  });
});

describe('pairProblems with any-symbol on', () => {
  const ready = pairPreviewFromPrices(2500, 2503, 'okx', 'binance', 0.05);
  const base = {
    tradableCount: 2, buy: 'okx' as const, sell: 'binance' as const, symbol: 'ETHUSDT', allowedSymbols: ['BTCUSDT'],
    size: 0.05, preview: ready, maxOrderUsd: 1000, usdtOnBuy: 5000 as number | null, baseOnSell: 1 as number | null,
  };

  it('accepts a symbol outside the list when the switch is on and both exchanges list it', () => {
    expect(pairProblems({ ...base, allowAnySymbol: true, listed: { buy: true, sell: true } })).toEqual([]);
  });

  it('still refuses it when the switch is off', () => {
    expect(pairProblems({ ...base, allowAnySymbol: false }).join(' ')).toMatch(/allowed list/i);
    expect(pairProblems(base).join(' ')).toMatch(/allowed list/i);
  });

  it('names the exchange that does not list the symbol', () => {
    expect(pairProblems({ ...base, allowAnySymbol: true, listed: { buy: true, sell: false } }).join(' ')).toMatch(/ETHUSDT is not listed on Binance/);
    expect(pairProblems({ ...base, allowAnySymbol: true, listed: { buy: false, sell: true } }).join(' ')).toMatch(/ETHUSDT is not listed on OKX/);
  });

  it('does not complain about listing while it is still unknown', () => {
    expect(pairProblems({ ...base, allowAnySymbol: true, listed: { buy: undefined, sell: undefined } })).toEqual([]);
  });

  it('does not need a listing for a symbol on the always-allowed list', () => {
    expect(pairProblems({ ...base, symbol: 'BTCUSDT', allowAnySymbol: true, listed: { buy: false, sell: false } })).toEqual([]);
  });
});
