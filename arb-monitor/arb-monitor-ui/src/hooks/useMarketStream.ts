'use client';

import { useCallback, useEffect } from 'react';
import type { StreamEventName } from '@arb-monitor/shared-types';
import { dashboardStore } from '../lib/stream-store';
import { useEventStream } from './useEventStream';

const STREAM_URL = '/api/stream/market';

const KNOWN_EVENTS = new Set<string>([
  'snapshot',
  'quotes',
  'latency',
  'heartbeat',
]);

/**
 * Connects the dashboard to the backend SSE channel exactly once per page
 * and routes every event into the global store. Call this from the page
 * root; every other component reads state via `useDashboardState`.
 */
export function useMarketStream(): void {
  const onEvent = useCallback(
    (name: string, data: unknown) => {
      if (KNOWN_EVENTS.has(name)) {
        dashboardStore.applyEvent(name as StreamEventName, data as never);
      }
    },
    [],
  );

  const status = useEventStream(STREAM_URL, onEvent);

  // Mirror connection status (and event freshness) into the store so the
  // StatusBar and other components can render it without prop drilling.
  useEffect(() => {
    dashboardStore.setConnection({ status });
  }, [status]);

  // Keep `lastEventAt` fresh — the watchdog in useEventStream already
  // cycles dead streams; this only powers the "data age" readout.
  useEffect(() => {
    if (status === 'live') {
      dashboardStore.setConnection({ lastEventAt: Date.now() });
    }
  }, [status]);

  // Ticker/heartbeat events refine freshness; a cheap 1s sweep keeps the
  // "last update" label honest even when only heartbeats arrive.
  useEffect(() => {
    const id = setInterval(() => {
      const { quotes, serverTime } = dashboardStore.getState();
      const freshestQuote = quotes.reduce<number | null>(
        (acc, q) => (acc === null || q.receivedAt > acc ? q.receivedAt : acc),
        null,
      );
      const mark =
        freshestQuote ?? (serverTime ? Date.parse(serverTime) : null);
      if (mark) dashboardStore.setConnection({ lastEventAt: mark });
    }, 1_000);
    return () => clearInterval(id);
  }, []);
}
