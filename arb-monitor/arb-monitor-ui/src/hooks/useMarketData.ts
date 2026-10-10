'use client';

import { useMemo } from 'react';
import type { CandleSeries, DepthSnapshot, ExchangeType, TradeTape } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { windowStats } from '../lib/chart/candles';
import { useResource } from '../lib/use-resource';
import { useRefreshOnChange } from './useRefreshOnChange';

/** A polled answer tagged with what it was asked for, so an answer for another market is never shown for this one. */
interface Tagged<T> {
  key: string;
  value: T;
}

function usePolled<T>(key: string, url: string, intervalMs: number, enabled: boolean) {
  const resource = useResource<Tagged<T>>(
    async (signal) => ({ key, value: await apiFetch<T>(url, { signal }) }),
    { intervalMs, enabled },
  );
  useRefreshOnChange(resource, key);
  const current = resource.data && resource.data.key === key ? resource.data.value : null;
  return { data: current, error: resource.error, updatedAt: resource.updatedAt };
}

const enc = encodeURIComponent;

/** The order book of one market, refreshed every 1.5 s (the server caches for a second). */
export function useDepth(exchange: ExchangeType, symbol: string, enabled = true) {
  const key = `${exchange}|${symbol}`;
  return usePolled<DepthSnapshot>(key, `/api/market/depth?exchange=${exchange}&symbol=${enc(symbol)}&levels=20`, 1_500, enabled && symbol !== '');
}

/** Recent public trades of one market, newest first. */
export function useTrades(exchange: ExchangeType, symbol: string, enabled = true) {
  const key = `${exchange}|${symbol}`;
  return usePolled<TradeTape>(key, `/api/market/trades?exchange=${exchange}&symbol=${enc(symbol)}&limit=40`, 1_500, enabled && symbol !== '');
}

const HOUR = 3_600_000;

/** Change, high, low and volume over the last 24 hours, from hourly candles; null until they have loaded. */
export function useStats24h(exchange: ExchangeType, symbol: string, enabled = true) {
  const key = `${exchange}|${symbol}`;
  const series = usePolled<CandleSeries>(key, `/api/market/candles?exchange=${exchange}&symbol=${enc(symbol)}&interval=1h&limit=30`, 20_000, enabled && symbol !== '');
  return useMemo(
    () => (series.data ? windowStats(series.data.candles, (series.updatedAt ?? Date.now()) - 24 * HOUR, HOUR) : null),
    [series.data, series.updatedAt],
  );
}
