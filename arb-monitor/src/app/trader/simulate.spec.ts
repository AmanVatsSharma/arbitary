import { ASSUMED_RTT_MS, PREP_ALLOWANCE_MS, describeSimulation, orderDelay, simulatePair, walk } from './simulate';

type Level = [number, number];

describe('walk', () => {
  it('takes from the best level first and then the next, as a market order does', () => {
    expect(walk([[100, 2], [101, 3]], 4)).toEqual({ filled: 4, value: 2 * 100 + 2 * 101 });
  });

  it('fills what the book has when it is thinner than the quantity', () => {
    expect(walk([[100, 2]], 5)).toEqual({ filled: 2, value: 200 });
  });

  it('fills nothing from an empty book or for a zero quantity', () => {
    expect(walk([], 1)).toEqual({ filled: 0, value: 0 });
    expect(walk([[100, 2]], 0)).toEqual({ filled: 0, value: 0 });
  });
});

describe('simulatePair', () => {
  const fees = { feeBuyBps: 10, feeSellBps: 5 };

  it('values a pair that fills both legs in full: sold after its fee minus bought with its fee', () => {
    const asks: Level[] = [[100, 5]];
    const bids: Level[] = [[100.6, 4], [100.3, 6]];
    const s = simulatePair({ asks, bids, qty: 5, ...fees, notionalUsd: 500 });
    // bought 5 at 100 = 500 (+0.1% = 500.5); sold 4 at 100.6 + 1 at 100.3 = 502.7 (-0.05% = 502.44865)
    expect(s.status).toBe('simulated');
    expect(s.matchedQty).toBe(5);
    expect(s.leftoverQty).toBe(0);
    expect(s.leftoverSide).toBeNull();
    expect(s.profitUsd).toBeCloseTo(502.44865 - 500.5, 9);
    expect(s.netBps).toBeCloseTo(((502.44865 - 500.5) / 500) * 10_000, 6);
    expect(s.buyLeg).toEqual({ filledQty: 5, usdtSpent: expect.closeTo(500.5, 9) });
    expect(s.sellLeg).toEqual({ filledQty: 5, usdtReceived: expect.closeTo(502.44865, 9) });
  });

  it('records a loss when the gap has closed by the time the orders arrive', () => {
    const s = simulatePair({ asks: [[100, 5]], bids: [[99.9, 5]], qty: 5, ...fees, notionalUsd: 500 });
    expect(s.status).toBe('simulated'); // both legs still fill: it is a real, losing trade
    expect(s.profitUsd).toBeCloseTo(499.5 * 0.9995 - 500.5, 9);
    expect(s.profitUsd).toBeLessThan(0);
    expect(s.netBps as number).toBeLessThan(0);
  });

  it('values only what both legs filled when one book is too thin, and reports the rest as a leftover', () => {
    const s = simulatePair({ asks: [[100, 5]], bids: [[100.6, 2]], qty: 5, ...fees, notionalUsd: 500 });
    expect(s.matchedQty).toBe(2);
    expect(s.profitUsd).toBeCloseTo(2 * 100.6 * 0.9995 - 2 * 100 * 1.001, 9);
    expect(s.leftoverQty).toBe(3);
    expect(s.leftoverSide).toBe('bought_more');
    expect(s.status).toBe('exposed'); // 3 coins at 100 = 300, well over the dust allowance
    // the accounts still moved by what each leg really filled, the leftover included
    expect(s.buyLeg.filledQty).toBe(5);
    expect(s.sellLeg.filledQty).toBe(2);
  });

  it('calls a tiny leftover dust, as a live pair does', () => {
    const s = simulatePair({ asks: [[100, 5]], bids: [[100.6, 4.995]], qty: 5, ...fees, notionalUsd: 500 });
    expect(s.leftoverQty).toBeCloseTo(0.005, 9);
    expect(s.status).toBe('exposed_dust'); // 0.005 coins is 0.50 USDT, within max(0.50, 0.2% of the trade)
  });

  it('says nothing was filled on empty books, and values nothing', () => {
    const s = simulatePair({ asks: [], bids: [], qty: 5, ...fees, notionalUsd: 500 });
    expect(s).toMatchObject({ status: 'none', profitUsd: 0, netBps: null, matchedQty: 0, leftoverQty: 0, leftoverSide: null });
  });

  it('reports a one-sided fill as a leftover and does not invent a profit for it', () => {
    const s = simulatePair({ asks: [], bids: [[100, 5]], qty: 5, ...fees, notionalUsd: 500 });
    expect(s.profitUsd).toBe(0);
    expect(s.netBps).toBeNull();
    expect(s.leftoverSide).toBe('sold_more');
    expect(s.status).toBe('exposed');
  });
});

describe('orderDelay', () => {
  it('is the slower exchange round trip plus the time the live path spends on its checks', () => {
    expect(orderDelay(40, 85)).toEqual({ ms: 85 + PREP_ALLOWANCE_MS, measured: true, rttMs: 85 });
  });

  it('assumes a round trip when an exchange has not been measured, and says it is assumed', () => {
    expect(orderDelay(40, null)).toEqual({ ms: ASSUMED_RTT_MS + PREP_ALLOWANCE_MS, measured: false, rttMs: ASSUMED_RTT_MS });
    expect(orderDelay(null, null).measured).toBe(false);
  });

  it('never assumes less than it measured', () => {
    expect(orderDelay(400, null).rttMs).toBe(400);
  });

  it('treats a negative or non-numeric reading (the probe has not answered) as unmeasured', () => {
    expect(orderDelay(-1, 60)).toMatchObject({ measured: false, rttMs: ASSUMED_RTT_MS });
    expect(orderDelay(Number.NaN, 60).measured).toBe(false);
  });
});

describe('describeSimulation', () => {
  const fill = simulatePair({ asks: [[100, 5]], bids: [[100.6, 5]], qty: 5, feeBuyBps: 10, feeSellBps: 5, notionalUsd: 500 });

  it('says it was simulated, how long it waited and why, and how the gap changed', () => {
    const text = describeSimulation(fill, { base: 'XYZ', delayMs: 285, rttMs: 85, measured: true, expectedNetBps: 45 });
    expect(text).toMatch(/simulated, not sent/i);
    expect(text).toContain('285 ms');
    expect(text).toContain("slower exchange's round trip of 85 ms");
    expect(text).toContain('45.0 bps after fees when decided');
    expect(text).not.toMatch(/leftover/i);
  });

  it('says when the round trip was assumed, not measured', () => {
    const text = describeSimulation(fill, { base: 'XYZ', delayMs: 350, rttMs: 150, measured: false, expectedNetBps: 45 });
    expect(text).toContain('assumed round trip of 150 ms');
  });

  it('names a leftover and says it is not valued', () => {
    const thin = simulatePair({ asks: [[100, 5]], bids: [[100.6, 2]], qty: 5, feeBuyBps: 10, feeSellBps: 5, notionalUsd: 500 });
    const text = describeSimulation(thin, { base: 'XYZ', delayMs: 285, rttMs: 85, measured: true, expectedNetBps: 45 });
    expect(text).toMatch(/3\.00000 XYZ more bought than sold; the leftover is not valued/);
  });

  it('says so when nothing matched', () => {
    const none = simulatePair({ asks: [], bids: [], qty: 5, feeBuyBps: 10, feeSellBps: 5, notionalUsd: 500 });
    expect(describeSimulation(none, { base: 'XYZ', delayMs: 285, rttMs: 85, measured: true, expectedNetBps: 45 })).toMatch(/nothing matched/i);
  });
});
