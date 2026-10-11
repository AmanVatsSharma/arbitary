import type { PairLeg, PairResult } from '@arb-monitor/shared-types';
import { noteOf, realizedProfit, statusOf } from './pnl';

const leg = (over: Partial<PairLeg>): PairLeg => ({ exchange: 'kucoin', side: 'buy', state: 'filled', filledSize: 5, avgFillPrice: 100, orderId: 'o1', ...over });

function result(buy: Partial<PairLeg>, sell: Partial<PairLeg>, over: Partial<PairResult> = {}): PairResult {
  return {
    outcome: 'filled_both', policy: 'auto_close', symbol: 'XYZUSDT', expectedNetBps: 38,
    legs: { buy: leg({ exchange: 'kucoin', side: 'buy', ...buy }), sell: leg({ exchange: 'mexc', side: 'sell', avgFillPrice: 100.54, orderId: 'o2', ...sell }) },
    ...over,
  };
}

const FEES = { buyBps: 10, sellBps: 5 };

describe('realizedProfit', () => {
  it('is what was sold after its fee minus what was bought with its fee, on the filled sizes', () => {
    const r = realizedProfit(result({}, {}), FEES);
    expect(r.profitUsd).toBeCloseTo(5 * (100.54 * 0.9995 - 100 * 1.001), 9);
    expect(r.matchedQty).toBe(5);
    expect(r.leftoverQty).toBe(0);
  });

  it('counts only the matched quantity when the two legs filled different amounts, and reports the leftover', () => {
    const r = realizedProfit(result({ filledSize: 5 }, { filledSize: 4.9 }, { outcome: 'exposed' }), FEES);
    expect(r.matchedQty).toBeCloseTo(4.9, 9);
    expect(r.leftoverQty).toBeCloseTo(0.1, 9);
    expect(r.profitUsd).toBeCloseTo(4.9 * (100.54 * 0.9995 - 100 * 1.001), 9);
  });

  it('is zero when nothing filled, and unknown when a fill has no price', () => {
    expect(realizedProfit(result({ filledSize: 0, state: 'failed' }, { filledSize: 0, state: 'failed' }, { outcome: 'none' }), FEES).profitUsd).toBe(0);
    expect(realizedProfit(result({ avgFillPrice: undefined }, {}), FEES).profitUsd).toBeNull();
  });

  it('estimates the loss of a one-sided fill that was closed again: two fees on the leg that filled', () => {
    // bought 5 at 100 on kucoin, the sell failed, the closing order sold it back on kucoin: at least 2 x 10 bps of 500
    const r = realizedProfit(result({}, { filledSize: 0, state: 'failed' }, { outcome: 'none', autoClose: { sent: true } }), FEES);
    expect(r.profitUsd).toBeCloseTo(-(500 * 20) / 10_000, 9);
  });
});

describe('statusOf', () => {
  it('maps the outcomes: filled both, nothing filled, and a leftover', () => {
    expect(statusOf(result({}, {}), 500, 100)).toBe('filled_both');
    expect(statusOf(result({ filledSize: 0, state: 'failed' }, { filledSize: 0, state: 'failed' }, { outcome: 'none' }), 500, 100)).toBe('none');
  });

  it('calls a small leftover dust (not worth halting for) and a real one exposed', () => {
    const dust = result({ filledSize: 5 }, { filledSize: 4.999 }, { outcome: 'exposed', exposure: { uncertain: false, description: 'x', close: { exchange: 'kucoin', side: 'sell', size: 0.001 } } });
    expect(statusOf(dust, 500, 100)).toBe('exposed_dust'); // $0.10
    const real = result({ filledSize: 5 }, { filledSize: 2, state: 'partial' }, { outcome: 'exposed', exposure: { uncertain: false, description: 'x', close: { exchange: 'kucoin', side: 'sell', size: 3 } } });
    expect(statusOf(real, 500, 100)).toBe('exposed'); // $300
  });

  it('never calls an uncertain result dust: an unconfirmed leg means we do not know what we hold', () => {
    const unsure = result({}, { state: 'unconfirmed', filledSize: 0 }, { outcome: 'exposed', exposure: { uncertain: true, description: 'x' } });
    expect(statusOf(unsure, 500, 100)).toBe('exposed');
  });

  it('calls a one-sided fill that was closed again an error: the trade did not happen', () => {
    expect(statusOf(result({}, { filledSize: 0, state: 'failed' }, { outcome: 'none', autoClose: { sent: true } }), 500, 100)).toBe('error');
  });
});

describe('noteOf', () => {
  it('says nothing for a clean trade', () => {
    expect(noteOf(result({}, {}))).toBeNull();
  });

  it('carries the failed leg message and the leftover description', () => {
    const r = result({}, { state: 'failed', filledSize: 0, error: { code: 'exchange_rejected', message: 'Insufficient balance' } }, {
      outcome: 'exposed', exposure: { uncertain: false, description: 'You bought 5 XYZ more than you sold.' },
    });
    const note = noteOf(r)!;
    expect(note).toContain('Insufficient balance');
    expect(note).toContain('You bought 5 XYZ');
  });

  it('says when the automatic close itself failed', () => {
    const r = result({}, { state: 'failed', filledSize: 0 }, { outcome: 'exposed', autoClose: { sent: false, error: { code: 'x', message: 'refused' } }, exposure: { uncertain: false, description: 'd' } });
    expect(noteOf(r)).toContain('refused');
  });
});
