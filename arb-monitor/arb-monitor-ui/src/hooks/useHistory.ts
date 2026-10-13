'use client';

import type { HistoryDay, HistoryOrdersPage, HistoryPair, HistoryRefreshResult } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { filtersToQuery, type HistoryFilters } from '../lib/history-format';
import { useResource } from '../lib/use-resource';

/** The last N days with their totals, newest first. Polled gently: today's row moves while orders are placed. */
export const useHistoryDays = (days = 30) => useResource<HistoryDay[]>((signal) => apiFetch(`/api/history/days?days=${days}`, { signal }), { intervalMs: 20_000 });

/** One page of a day's orders. A new filter or page starts a new request; the previous answer stays until it arrives. */
export const useHistoryOrders = (f: HistoryFilters, limit: number, offset: number) =>
  useResource<HistoryOrdersPage>((signal) => apiFetch(`/api/history/orders?${filtersToQuery(f, limit, offset)}`, { signal }), { intervalMs: 10_000 });

export const useHistoryPairs = (day: string) => useResource<HistoryPair[]>((signal) => apiFetch(`/api/history/pairs?day=${day}`, { signal }), { intervalMs: 10_000 });

/** Asks the exchanges about orders that were open or unconfirmed and records what they say. */
export const refreshOpenOrders = () => apiFetch<HistoryRefreshResult>('/api/history/refresh', { method: 'POST', json: {} });

/** The address of the CSV for a day and the filters in force. */
export const historyCsvHref = (f: HistoryFilters): string => `/api/history/export?${filtersToQuery(f, 500, 0).replace(/&limit=\d+&offset=\d+$/, '')}`;
