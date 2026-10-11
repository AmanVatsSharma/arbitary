'use client';

import type { ArbitrageSettings, DataStats, TraderMode, TraderState, TraderSummary, TraderTrade } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

/** The trader's state: mode, counters, readiness. Polled, so the page shows a halt within seconds. */
export const useTraderState = () => useResource<TraderState>((signal) => apiFetch('/api/trader/state', { signal }), { intervalMs: 3_000 });

export const useTraderTrades = (mode: 'all' | 'dry_run' | 'live', limit = 100) =>
  useResource<TraderTrade[]>((signal) => apiFetch(`/api/trader/trades?limit=${limit}${mode === 'all' ? '' : `&mode=${mode}`}`, { signal }), { intervalMs: 5_000 });

export const useTraderSummary = (hours = 24) => useResource<TraderSummary>((signal) => apiFetch(`/api/trader/summary?hours=${hours}`, { signal }), { intervalMs: 10_000 });

export const useDataStats = () => useResource<DataStats>((signal) => apiFetch('/api/data/stats', { signal }), { intervalMs: 30_000 });

/** Switches the mode. Live needs `confirm` to be the words the server asks for. */
export const setTraderMode = (mode: TraderMode, confirm?: string) => apiFetch<TraderState>('/api/trader/mode', { method: 'POST', json: { mode, ...(confirm ? { confirm } : {}) } });

/** The stop button. */
export const haltTrader = () => apiFetch<TraderState>('/api/trader/halt', { method: 'POST', json: {} });

/** A partial update of the scanner and trader settings; the server validates it. The mode is never part of it. */
export const saveArbitrageSettings = (update: { scanner?: Partial<ArbitrageSettings['scanner']>; trader?: Partial<ArbitrageSettings['trader']> }) =>
  apiFetch<ArbitrageSettings>('/api/trader/settings', { method: 'PUT', json: update });

export const pruneHistory = (table: 'arb_shadow' | 'arb_bot_trades', olderThanDays: number) =>
  apiFetch<{ table: string; olderThanDays: number; deleted: number }>('/api/data/prune', { method: 'POST', json: { table, olderThanDays } });
