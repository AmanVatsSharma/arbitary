import { PortfolioService } from './portfolio.service';

const balances = [
  { asset: 'BTC', free: 0.5, locked: 0.1 },
  { asset: 'USDT', free: 100, locked: 0 },
  { asset: 'XYZ', free: 1, locked: 0 },
];
const prices = {
  snapshot: async () => ({ usdPrice: (a: string) => (a === 'USDT' ? 1 : a === 'BTC' ? 60000 : null) }),
};

function make(opts: { connected?: boolean; balances?: typeof balances } = {}) {
  const execution = {
    isLiveConfigured: () => opts.connected ?? true,
    getAccountBalance: jest.fn(async () => opts.balances ?? balances),
  };
  return new PortfolioService(execution as never, prices as never);
}

describe('PortfolioService', () => {
  it('values balances with real prices and lists unvalued assets instead of guessing', async () => {
    const summary = await make().getSummary();
    expect(summary.totalValue).toBeCloseTo(0.6 * 60000 + 100, 6);
    expect(summary.byExchange[0].unvaluedAssets).toEqual(['XYZ']);
    expect(summary.byExchange[0].balances.BTC).toMatchObject({ asset: 'BTC', free: 0.5, locked: 0.1, total: 0.6 });
  });

  it('gives each asset its own USD value, and null (never 0) when there is no USDT market', async () => {
    const { balances: b } = (await make().getSummary()).byExchange[0];
    expect(b.BTC.valueUsd).toBeCloseTo(0.6 * 60000, 6);
    expect(b.USDT.valueUsd).toBe(100);
    expect(b.XYZ.valueUsd).toBeNull();
  });

  it('reports an empty portfolio (not an invented one) when Binance is not connected', async () => {
    const summary = await make({ connected: false }).getSummary();
    expect(summary.totalValue).toBe(0);
    expect(summary.byExchange).toEqual([]);
  });

  it('tracks the peak from observed values only — no hard-coded starting balance', async () => {
    const svc = make();
    const first = await svc.getSummary();
    expect(first.peakValue).toBe(first.totalValue);
    expect(first.drawdownFromPeak).toBe(0);
  });

  it('survives a price-feed outage by leaving non-USDT assets unvalued', async () => {
    const execution = { isLiveConfigured: () => true, getAccountBalance: async () => balances };
    const broken = {
      snapshot: async () => {
        throw new Error('down');
      },
    };
    const summary = await new PortfolioService(execution as never, broken as never).getSummary();
    expect(summary.totalValue).toBe(100);
    expect(summary.byExchange[0].unvaluedAssets).toEqual(['BTC', 'XYZ']);
    expect(summary.byExchange[0].balances.BTC.valueUsd).toBeNull();
    expect(summary.byExchange[0].balances.USDT.valueUsd).toBe(100);
  });
});
