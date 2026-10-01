'use client';

import { useEffect, useRef, useState } from 'react';
import type { ConnectionStatus } from '../lib/stream-store';

export interface EventStreamOptions {
  /** Reconnect with no event for this long (ms). Default 15s. */
  staleAfterMs?: number;
}

export type StreamEventHandler = (name: string, data: unknown) => void;

/**
 * Resilient SSE consumer built on the native EventSource.
 *
 * - Manual reconnect with exponential backoff + full jitter (capped 30s)
 *   instead of EventSource's aggressive default retry loop
 * - Staleness watchdog: heartbeats should arrive every few seconds; if the
 *   stream goes quiet the connection is force-cycled
 * - `navigator.onLine` awareness: pauses retries while the browser itself
 *   is offline and reconnects immediately on `online`
 * - Handler is kept in a ref so handler changes never rebuild the stream
 */
export function useEventStream(
  url: string,
  onEvent: StreamEventHandler,
  options: EventStreamOptions = {},
): ConnectionStatus {
  const { staleAfterMs = 15_000 } = options;
  const [status, setStatus] = useState<ConnectionStatus>('connecting');

  const handlerRef = useRef(onEvent);
  useEffect(() => {
    handlerRef.current = onEvent;
  }, [onEvent]);

  useEffect(() => {
    let es: EventSource | null = null;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    let attempts = 0;
    let lastEventAt: number | null = null;
    let disposed = false;

    const clearRetry = () => {
      if (retryTimer) clearTimeout(retryTimer);
      retryTimer = null;
    };

    const connect = () => {
      if (disposed) return;
      setStatus(attempts === 0 ? 'connecting' : 'reconnecting');
      es = new EventSource(url);

      const handle = (ev: MessageEvent) => {
        lastEventAt = Date.now();
        if (attempts > 0) {
          attempts = 0;
          setStatus('live');
        } else if (es?.readyState === EventSource.OPEN) {
          setStatus('live');
        }
        try {
          handlerRef.current(ev.type, JSON.parse(String(ev.data)));
        } catch {
          // Malformed payload — drop it, stream itself stays healthy.
        }
      };

      for (const name of ['snapshot', 'quotes', 'latency', 'heartbeat']) {
        es.addEventListener(name, handle as EventListener);
      }

      es.onerror = () => {
        if (disposed) return;
        es?.close();
        es = null;
        scheduleRetry();
      };
    };

    const scheduleRetry = () => {
      if (disposed) return;
      clearRetry();
      if (typeof navigator !== 'undefined' && !navigator.onLine) {
        setStatus('offline');
        return; // the 'online' listener below resumes reconnection
      }
      attempts += 1;
      setStatus('reconnecting');
      const base = Math.min(1_000 * 2 ** Math.min(attempts, 6), 30_000);
      const delay = Math.round(base * (0.5 + Math.random() * 0.5));
      retryTimer = setTimeout(connect, delay);
    };

    // Watchdog: force-cycle a connection that has gone silent. Only acts
    // while an EventSource actually exists — between retries (es === null)
    // the backoff timer owns reconnection, and interfering here would
    // cancel-and-reschedule it forever, deadlocking the reconnect.
    const watchdog = setInterval(() => {
      if (disposed || !es) return;
      if (
        lastEventAt !== null &&
        Date.now() - lastEventAt > staleAfterMs
      ) {
        es.close();
        es = null;
        scheduleRetry();
      }
    }, 5_000);

    const onOnline = () => {
      if (disposed) return;
      attempts = 0;
      clearRetry();
      es?.close();
      es = null;
      connect();
    };
    window.addEventListener('online', onOnline);

    connect();

    return () => {
      disposed = true;
      clearRetry();
      clearInterval(watchdog);
      window.removeEventListener('online', onOnline);
      es?.close();
      es = null;
    };
  }, [url, staleAfterMs]);

  return status;
}
