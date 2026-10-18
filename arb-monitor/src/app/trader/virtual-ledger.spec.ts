import { VirtualLedger } from './virtual-ledger';

describe('VirtualLedger', () => {
  it('leaves the real balance alone until something was simulated', () => {
    const l = new VirtualLedger();
    expect(l.free('okx', 'USDT', 500)).toBe(500);
    expect(l.free('okx', 'XYZ', 0)).toBe(0);
  });

  it('applies simulated fills on top of the real balance, per exchange and per asset', () => {
    const l = new VirtualLedger();
    l.adjust('okx', 'USDT', -100.1); // a simulated buy on OKX
    l.adjust('okx', 'XYZ', 5);
    l.adjust('mexc', 'XYZ', -5); // the matching simulated sell on MEXC
    l.adjust('mexc', 'USDT', 100.5);
    expect(l.free('okx', 'USDT', 500)).toBeCloseTo(399.9, 9);
    expect(l.free('okx', 'XYZ', 0)).toBe(5);
    expect(l.free('mexc', 'XYZ', 5)).toBe(0);
    expect(l.free('mexc', 'USDT', 400)).toBeCloseTo(500.5, 9);
    expect(l.free('bitget', 'USDT', 500)).toBe(500); // another exchange is untouched
  });

  it('adds up several fills', () => {
    const l = new VirtualLedger();
    l.adjust('okx', 'USDT', -50);
    l.adjust('okx', 'USDT', -50);
    expect(l.free('okx', 'USDT', 500)).toBe(400);
  });

  it('never reports a negative balance', () => {
    const l = new VirtualLedger();
    l.adjust('mexc', 'XYZ', -10);
    expect(l.free('mexc', 'XYZ', 4)).toBe(0);
  });

  it('forgets everything when reset', () => {
    const l = new VirtualLedger();
    l.adjust('okx', 'USDT', -100);
    l.reset();
    expect(l.free('okx', 'USDT', 500)).toBe(500);
  });
});
