import { sizeFromBooks } from './depth';

type Level = [number, number];

describe('sizeFromBooks', () => {
  const asks: Level[] = [[100.0, 5], [100.2, 10]]; // where we buy, best (lowest) first
  const bids: Level[] = [[100.6, 4], [100.3, 6]]; // where we sell, best (highest) first

  it('walks both books while the next unit still nets positive after both fees', () => {
    // fees: buy 10 bps, sell 5 bps.
    //  4 units: ask 100.0 (cost 100.1 with fee) against bid 100.6 (proceeds 100.5497)  -> positive
    //  1 unit : ask 100.0 against the next bid 100.3 (proceeds 100.24985)               -> positive
    //  next   : ask 100.2 (cost 100.3002) against bid 100.3 (100.24985)                -> negative: stop
    const r = sizeFromBooks(asks, bids, 10, 5, 1_000_000, 123);
    expect(r).not.toBeNull();
    expect(r!.qty).toBeCloseTo(5, 9);
    expect(r!.notionalUsd).toBeCloseTo(500.0, 9);
    expect(r!.avgBuy).toBeCloseTo(100.0, 9);
    expect(r!.avgSell).toBeCloseTo((4 * 100.6 + 1 * 100.3) / 5, 9);
    expect(r!.netProfitUsd).toBeCloseTo(4 * 100.6 * 0.9995 + 1 * 100.3 * 0.9995 - 5 * 100.0 * 1.001, 9);
    expect(r!.netProfitUsd).toBeCloseTo(1.94865, 9);
    expect(r!.cappedByLimit).toBe(false);
    expect(r!.at).toBe(123);
  });

  it('stops at the per-order cap and says the cap, not the books, set the size', () => {
    const r = sizeFromBooks(asks, bids, 10, 5, 250, 1);
    expect(r!.qty).toBeCloseTo(2.5, 9);
    expect(r!.notionalUsd).toBeCloseTo(250, 9);
    expect(r!.netProfitUsd).toBeCloseTo(2.5 * (100.6 * 0.9995 - 100.0 * 1.001), 9);
    expect(r!.cappedByLimit).toBe(true);
  });

  it('is null when the best bid does not beat the best ask after fees', () => {
    expect(sizeFromBooks([[100, 5]], [[100.05, 5]], 10, 10, 1000, 1)).toBeNull(); // 5 bps gap against 20 bps of fees
    expect(sizeFromBooks([[100, 5]], [[99, 5]], 0, 0, 1000, 1)).toBeNull();
  });

  it('is null for an empty book, a zero cap, or levels with no size', () => {
    expect(sizeFromBooks([], bids, 10, 5, 1000, 1)).toBeNull();
    expect(sizeFromBooks(asks, [], 10, 5, 1000, 1)).toBeNull();
    expect(sizeFromBooks(asks, bids, 10, 5, 0, 1)).toBeNull();
    expect(sizeFromBooks([[100, 0]], [[101, 0]], 0, 0, 1000, 1)).toBeNull();
  });

  it('is limited by the thinner side: 1 unit of bid depth means at most 1 unit', () => {
    const r = sizeFromBooks([[100, 50]], [[101, 1]], 0, 0, 1_000_000, 1);
    expect(r!.qty).toBeCloseTo(1, 9);
    expect(r!.netProfitUsd).toBeCloseTo(1, 9);
  });

  it('with zero fees every positive gap is profit: 3 units at +1 each', () => {
    const r = sizeFromBooks([[100, 3]], [[101, 3]], 0, 0, 1_000_000, 1);
    expect(r!.netProfitUsd).toBeCloseTo(3, 9);
  });

  it('never reports a negative profit', () => {
    for (const [fb, fs] of [[0, 0], [10, 10], [50, 50]]) {
      const r = sizeFromBooks(asks, bids, fb, fs, 1000, 1);
      if (r) expect(r.netProfitUsd).toBeGreaterThan(0);
    }
  });
});
