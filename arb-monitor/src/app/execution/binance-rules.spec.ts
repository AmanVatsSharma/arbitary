import { readFileSync } from 'fs';
import { join } from 'path';
import { applyBinanceRules, parseBinanceRules } from './binance-rules';
import { OrderNotSentError } from './venues/venue';

// Real responses from Binance (captured 2026-10-10), trimmed to the filters that matter.
const fixture = (name: string): unknown => JSON.parse(readFileSync(join(__dirname, '__fixtures__', name), 'utf8'));
const DOGE = parseBinanceRules(fixture('binance-exchangeinfo-DOGEUSDT.json'), 'DOGEUSDT');
const BTC = parseBinanceRules(fixture('binance-exchangeinfo-BTCUSDT.json'), 'BTCUSDT');

const order = (over: Record<string, unknown> = {}) => ({ side: 'buy' as const, type: 'limit' as const, size: 1, price: 1, ...over });
const refusal = (fn: () => unknown): string => {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(OrderNotSentError);
    return (e as Error).message;
  }
  throw new Error('expected a refusal');
};

describe('parseBinanceRules', () => {
  it('reads the tick, the lot step, the minimums and the order types of a trading symbol', () => {
    expect(DOGE).toMatchObject({ symbol: 'DOGEUSDT', tickSize: '0.00001000', stepSize: '1.00000000', minQty: 1, minPrice: 0.00001, maxPrice: 1000, minNotional: 1 });
    expect(DOGE.orderTypes).toContain('LIMIT');
    expect(BTC).toMatchObject({ tickSize: '0.01000000', stepSize: '0.00001000', minNotional: 5 });
  });

  it('treats a market step of zero as "same as the lot step"', () => {
    expect(DOGE.marketStepSize).toBeNull();
  });

  it('refuses a symbol that is not trading', () => {
    const body = { symbols: [{ symbol: 'XUSDT', status: 'BREAK', orderTypes: ['LIMIT'], filters: [] }] };
    expect(refusal(() => parseBinanceRules(body, 'XUSDT'))).toMatch(/not trading/i);
  });

  it('refuses when the rules are missing or unreadable, rather than guessing', () => {
    expect(refusal(() => parseBinanceRules({}, 'DOGEUSDT'))).toMatch(/rules/i);
    expect(refusal(() => parseBinanceRules(null, 'DOGEUSDT'))).toMatch(/rules/i);
    const noFilters = { symbols: [{ symbol: 'DOGEUSDT', status: 'TRADING', orderTypes: ['LIMIT'], filters: [] }] };
    expect(refusal(() => parseBinanceRules(noFilters, 'DOGEUSDT'))).toMatch(/rules/i);
    const body = fixture('binance-exchangeinfo-DOGEUSDT.json') as { symbols: Array<{ filters: Array<Record<string, unknown>> }> };
    body.symbols[0].filters = body.symbols[0].filters.map((f) => (f.filterType === 'LOT_SIZE' ? { ...f, stepSize: 'abc' } : f));
    expect(refusal(() => parseBinanceRules(body, 'DOGEUSDT'))).toMatch(/rules/i);
  });
});

describe('applyBinanceRules: a limit order', () => {
  it('keeps the price the user typed to the symbol\'s own tick (the bug: every price used to be cut to 2 decimals)', () => {
    const r = applyBinanceRules(DOGE, order({ size: 150, price: 0.086249 }));
    expect(r.price).toBe('0.08625'); // not 0.09
    expect(r.quantity).toBe('150');
  });

  it('floors the size to the lot step: whole coins for DOGE, five decimals for BTC', () => {
    expect(applyBinanceRules(DOGE, order({ size: 150.7, price: 0.0862 })).quantity).toBe('150');
    expect(applyBinanceRules(BTC, order({ size: 0.002001, price: 60000 })).quantity).toBe('0.002');
    expect(applyBinanceRules(BTC, order({ size: 0.0020199, price: 60000 })).quantity).toBe('0.00201');
  });

  it('writes the price on the tick: two decimals for BTC', () => {
    expect(applyBinanceRules(BTC, order({ size: 0.001, price: 60123.456 })).price).toBe('60123.46');
  });

  it('refuses a size below the smallest step, saying so', () => {
    expect(refusal(() => applyBinanceRules(DOGE, order({ size: 0.5, price: 0.0862 })))).toMatch(/smallest|step|minimum/i);
  });

  it('refuses an order worth less than the exchange minimum', () => {
    // 5 DOGE at 0.0862 is $0.43, under the $1 minimum
    expect(refusal(() => applyBinanceRules(DOGE, order({ size: 5, price: 0.0862 })))).toMatch(/minimum/i);
  });

  it('refuses a price outside the range the exchange accepts', () => {
    expect(refusal(() => applyBinanceRules(DOGE, order({ size: 100, price: 5000 })))).toMatch(/price/i);
    expect(refusal(() => applyBinanceRules(DOGE, order({ size: 100, price: 0.000001 })))).toMatch(/price/i);
  });

  it('refuses a price that rounds to nothing', () => {
    expect(refusal(() => applyBinanceRules(BTC, order({ size: 1, price: 0.001 })))).toMatch(/price/i);
  });
});

describe('applyBinanceRules: a market order', () => {
  it('applies the lot step and no price', () => {
    const r = applyBinanceRules(DOGE, order({ type: 'market', price: undefined, size: 150.7 }));
    expect(r.quantity).toBe('150');
    expect(r.price).toBeUndefined();
  });

  it('uses the market lot step when the exchange sets one', () => {
    const rules = { ...BTC, marketStepSize: '0.001' };
    expect(applyBinanceRules(rules, order({ type: 'market', price: undefined, size: 0.0129 })).quantity).toBe('0.012');
  });

  it('refuses a market order the symbol does not offer', () => {
    const noMarket = { ...DOGE, orderTypes: ['LIMIT'] };
    expect(refusal(() => applyBinanceRules(noMarket, order({ type: 'market', price: undefined, size: 100 })))).toMatch(/MARKET/);
  });
});
