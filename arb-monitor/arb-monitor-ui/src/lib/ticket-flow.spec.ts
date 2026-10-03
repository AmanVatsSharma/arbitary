import { ApiError } from './api';
import { flowReducer, initialFlow, type PlacedOrder } from './ticket-flow';

const order: PlacedOrder = {
  id: 'ord_1',
  status: 'filled',
  filledSize: 0.002,
  avgFillPrice: 60250,
  symbol: 'BTCUSDT',
  side: 'buy',
  type: 'market',
  size: 0.002,
};

const submitting = () => flowReducer(flowReducer(initialFlow, { type: 'review' }), { type: 'confirm' });

describe('ticket flow', () => {
  it('starts idle', () => expect(initialFlow.step).toBe('idle'));

  it('opens the review step only from idle', () => {
    expect(flowReducer(initialFlow, { type: 'review' }).step).toBe('review');
    expect(flowReducer(submitting(), { type: 'review' }).step).toBe('submitting');
  });

  it('confirm is only possible from review (no accidental double submit)', () => {
    expect(flowReducer(initialFlow, { type: 'confirm' }).step).toBe('idle');
    const s = submitting();
    expect(s.step).toBe('submitting');
    expect(flowReducer(s, { type: 'confirm' })).toBe(s);
  });

  it('cancel returns from review to idle but is ignored while submitting', () => {
    const review = flowReducer(initialFlow, { type: 'review' });
    expect(flowReducer(review, { type: 'cancel' }).step).toBe('idle');
    const s = flowReducer(review, { type: 'confirm' });
    expect(flowReducer(s, { type: 'cancel' }).step).toBe('submitting');
  });

  it('shows ONLY what Binance returned on success', () => {
    const done = flowReducer(submitting(), { type: 'succeeded', order });
    expect(done).toMatchObject({ step: 'result', order, error: null });
  });

  it('keeps the error and no order on failure', () => {
    const err = new ApiError(409, 'exchange_not_connected', 'Connect Binance');
    const failed = flowReducer(submitting(), { type: 'failed', error: err });
    expect(failed).toMatchObject({ step: 'result', order: null, error: err });
  });

  it('ignores a late success or failure once the flow was reset', () => {
    const err = new ApiError(502, 'exchange_unconfirmed', 'timeout');
    expect(flowReducer(initialFlow, { type: 'succeeded', order })).toBe(initialFlow);
    expect(flowReducer(initialFlow, { type: 'failed', error: err })).toBe(initialFlow);
  });

  it('reset clears everything', () => {
    const done = flowReducer(submitting(), { type: 'succeeded', order });
    expect(flowReducer(done, { type: 'reset' })).toEqual(initialFlow);
  });
});
