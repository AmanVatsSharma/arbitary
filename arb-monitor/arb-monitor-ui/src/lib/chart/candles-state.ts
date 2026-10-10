import type { ChartCandle } from '@arb-monitor/shared-types';
import { mergeLatest, prependOlder } from './candles';

/*
 * The chart's candle state as a pure reducer. Every action carries the KEY (exchange, symbol, timeframe) it was
 * requested for, and an action for any other key is ignored: a slow answer for the pair the user already left must
 * never be drawn on the pair they are looking at.
 */

export interface CandlesState {
  key: string;
  candles: ChartCandle[];
  status: 'loading' | 'ready' | 'error';
  error: string | null;
  /** The server answered from an older copy because the exchange failed. */
  stale: boolean;
  /** No older history is left to load. */
  exhausted: boolean;
  loadingOlder: boolean;
  updatedAt: number | null;
}

export type CandlesAction =
  | { type: 'reset'; key: string }
  | { type: 'loaded'; key: string; candles: ChartCandle[]; stale: boolean; at: number }
  | { type: 'polled'; key: string; candles: ChartCandle[]; stale: boolean; at: number }
  | { type: 'olderStart'; key: string }
  | { type: 'older'; key: string; candles: ChartCandle[] }
  | { type: 'failed'; key: string; message: string };

export const initialCandles = (key: string): CandlesState => ({
  key,
  candles: [],
  status: 'loading',
  error: null,
  stale: false,
  exhausted: false,
  loadingOlder: false,
  updatedAt: null,
});

export function candlesReducer(state: CandlesState, action: CandlesAction): CandlesState {
  if (action.type === 'reset') return initialCandles(action.key);
  if (action.key !== state.key) return state;
  switch (action.type) {
    case 'loaded':
      return { ...state, candles: action.candles, status: 'ready', error: null, stale: action.stale, updatedAt: action.at };
    case 'polled':
      return { ...state, candles: mergeLatest(state.candles, action.candles), status: 'ready', error: null, stale: action.stale, updatedAt: action.at };
    case 'olderStart':
      return { ...state, loadingOlder: true };
    case 'older': {
      const merged = prependOlder(state.candles, action.candles);
      return { ...state, candles: merged, loadingOlder: false, exhausted: merged.length === state.candles.length };
    }
    case 'failed':
      return { ...state, status: state.candles.length === 0 ? 'error' : state.status, error: action.message, loadingOlder: false };
  }
}
