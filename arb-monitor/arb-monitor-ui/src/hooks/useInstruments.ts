'use client';

import { useCallback, useRef } from 'react';
import type { ExchangeType, InstrumentInfo } from '@arb-monitor/shared-types';
import { apiFetch, ApiError } from '../lib/api';
import { useResource } from '../lib/use-resource';
import { useRefreshOnChange } from './useRefreshOnChange';

export interface InstrumentPage {
  items: InstrumentInfo[];
  /** How many symbols matched in total (items may be only the first page). */
  total: number;
}

/** Symbols of one exchange matching a search, ranked by 24h volume; refreshed every few seconds. */
export function useInstruments(exchange: ExchangeType, query: string, limit = 50, enabled = true) {
  const q = query.trim();
  const resource = useResource<InstrumentPage>(
    (signal) =>
      apiFetch(`/api/instruments?exchange=${exchange}&q=${encodeURIComponent(q)}&limit=${limit}`, { signal }),
    { intervalMs: 3_000, enabled },
  );
  useRefreshOnChange(resource, `${exchange}|${q}|${limit}`);
  return resource;
}

/** What one lookup answered, tagged with what it was asked, so an answer for another symbol is never taken for this one. */
interface Lookup {
  exchange: ExchangeType;
  symbol: string;
  /** null when the exchange does not list the symbol (a 404 is an answer, not a failure). */
  info: InstrumentInfo | null;
}

/**
 * One symbol with its latest price.
 * - `info` is the instrument, only ever for the exchange and symbol asked about (null while loading or unlisted).
 * - `listed` is true or false once this exact symbol has been answered, undefined until then.
 * - `sincePollMs()` is the time since the answer arrived, to add to the price's age.
 */
export function useInstrument(exchange: ExchangeType, symbol: string, enabled = true) {
  const fetchedAt = useRef(0);
  const resource = useResource<Lookup>(
    async (signal) => {
      let info: InstrumentInfo | null;
      try {
        info = await apiFetch<InstrumentInfo>(`/api/instruments/${exchange}/${encodeURIComponent(symbol)}`, { signal });
      } catch (e) {
        if (!(e instanceof ApiError && e.status === 404)) throw e;
        info = null;
      }
      fetchedAt.current = Date.now();
      return { exchange, symbol, info };
    },
    { intervalMs: 3_000, enabled: enabled && symbol !== '' },
  );
  useRefreshOnChange(resource, `${exchange}|${symbol}`);
  const sincePollMs = useCallback(() => (fetchedAt.current === 0 ? 0 : Date.now() - fetchedAt.current), []);
  const current = resource.data && resource.data.exchange === exchange && resource.data.symbol === symbol ? resource.data : null;
  return {
    info: current?.info ?? null,
    listed: current ? current.info !== null : undefined,
    error: resource.error,
    sincePollMs,
    refresh: resource.refresh,
  };
}
