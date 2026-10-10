'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import type { CandleSeries, ChartInterval, ExchangeType } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { candlesReducer, initialCandles } from '../lib/chart/candles-state';
import { shortReason } from '../lib/error-messages';

/** Candles asked for when a chart opens (500 is the most MEXC gives in one call), and for each older page. */
const PAGE = 500;
/** How often the newest candles are re-read. The server caches for a second, so faster would only repeat the answer. */
const POLL_MS = 2_000;
/** A poll asks for a few candles: enough to cover a candle that closed since the last one. */
const POLL_COUNT = 3;

/**
 * The candles of one market and timeframe: the latest page on open, then a poll that keeps the forming candle live,
 * and `loadOlder` for history when the user scrolls back. Every answer is tagged with the key it was asked for (the
 * reducer ignores the rest), and polling pauses while the tab is hidden.
 */
export function useCandles(exchange: ExchangeType, symbol: string, interval: ChartInterval, enabled = true) {
  const key = `${exchange}|${symbol}|${interval}`;
  const [state, dispatch] = useReducer(candlesReducer, key, initialCandles);
  const stateRef = useRef(state);
  stateRef.current = state;

  useEffect(() => {
    if (!enabled || symbol === '') return;
    dispatch({ type: 'reset', key });
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | null = null;
    let stopped = false;
    const url = (limit: number, before?: number) =>
      `/api/market/candles?exchange=${exchange}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${limit}${before ? `&before=${before}` : ''}`;

    async function load(kind: 'loaded' | 'polled', limit: number) {
      try {
        const s = await apiFetch<CandleSeries>(url(limit), { signal: controller.signal });
        if (!stopped) dispatch({ type: kind, key, candles: s.candles, stale: s.stale, at: Date.now() });
      } catch (e) {
        if (stopped || (e as Error)?.name === 'AbortError') return;
        dispatch({ type: 'failed', key, message: shortReason(e) });
      }
    }

    async function tick() {
      if (stopped) return;
      if (!document.hidden) {
        // Until the first page has arrived, a poll must fetch the whole page, not three candles.
        const empty = stateRef.current.key !== key || stateRef.current.candles.length === 0;
        await load(empty ? 'loaded' : 'polled', empty ? PAGE : POLL_COUNT);
      }
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    }

    void load('loaded', PAGE).then(() => {
      if (!stopped) timer = setTimeout(tick, POLL_MS);
    });
    return () => {
      stopped = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [key, enabled, exchange, symbol, interval]);

  const loadOlder = useCallback(async () => {
    const s = stateRef.current;
    if (s.key !== key || s.loadingOlder || s.exhausted || s.candles.length === 0) return;
    dispatch({ type: 'olderStart', key });
    try {
      const older = await apiFetch<CandleSeries>(
        `/api/market/candles?exchange=${exchange}&symbol=${encodeURIComponent(symbol)}&interval=${interval}&limit=${PAGE}&before=${s.candles[0].t}`,
      );
      dispatch({ type: 'older', key, candles: older.candles });
    } catch (e) {
      dispatch({ type: 'failed', key, message: shortReason(e) });
    }
  }, [key, exchange, symbol, interval]);

  // For the render after a key change and before the reset lands, show nothing rather than the previous market.
  const current = state.key === key;
  return {
    candles: current ? state.candles : [],
    status: current ? state.status : ('loading' as const),
    error: current ? state.error : null,
    stale: current ? state.stale : false,
    exhausted: current ? state.exhausted : false,
    loadingOlder: current ? state.loadingOlder : false,
    updatedAt: current ? state.updatedAt : null,
    loadOlder,
  };
}
