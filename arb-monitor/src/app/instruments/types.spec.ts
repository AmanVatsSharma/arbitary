import { spreadBps } from './types';

describe('spreadBps', () => {
  it('is the bid-ask gap as basis points of the mid price', () => {
    // gap 0.1 on a mid of 100.05 is 9.995 bps
    expect(spreadBps(100, 100.1)).toBeCloseTo(9.995, 2);
  });

  it('is zero for a locked book', () => {
    expect(spreadBps(50, 50)).toBe(0);
  });

  it('is null when a side is zero, negative or not a number', () => {
    expect(spreadBps(0, 1)).toBeNull();
    expect(spreadBps(-1, 1)).toBeNull();
    expect(spreadBps(NaN, 1)).toBeNull();
    expect(spreadBps(1, Infinity)).toBeNull();
  });

  it('is null for a crossed book rather than a negative spread', () => {
    expect(spreadBps(2, 1)).toBeNull();
  });
});
