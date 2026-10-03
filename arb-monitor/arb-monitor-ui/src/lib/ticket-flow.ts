import type { ApiError } from './api';

export interface PlacedOrder {
  id: string;
  status: string;
  filledSize: number;
  avgFillPrice?: number;
  symbol?: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  size: number;
}

export interface FlowState {
  step: 'idle' | 'review' | 'submitting' | 'result';
  order: PlacedOrder | null;
  error: ApiError | null;
}

export type FlowEvent =
  | { type: 'review' }
  | { type: 'cancel' }
  | { type: 'confirm' }
  | { type: 'succeeded'; order: PlacedOrder }
  | { type: 'failed'; error: ApiError }
  | { type: 'reset' };

export const initialFlow: FlowState = { step: 'idle', order: null, error: null };

/**
 * idle, review, submitting, result. Each transition is only legal from one step, so an order can
 * be sent only after the review step, only once, and the result only ever holds what the server
 * answered.
 */
export function flowReducer(state: FlowState, event: FlowEvent): FlowState {
  switch (event.type) {
    case 'review':
      return state.step === 'idle' ? { step: 'review', order: null, error: null } : state;
    case 'cancel':
      return state.step === 'review' ? initialFlow : state;
    case 'confirm':
      return state.step === 'review' ? { step: 'submitting', order: null, error: null } : state;
    case 'succeeded':
      return state.step === 'submitting' ? { step: 'result', order: event.order, error: null } : state;
    case 'failed':
      return state.step === 'submitting' ? { step: 'result', order: null, error: event.error } : state;
    case 'reset':
      return initialFlow;
  }
}
