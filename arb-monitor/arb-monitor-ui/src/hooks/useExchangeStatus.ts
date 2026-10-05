'use client';

import { useEffect } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
import { useRefreshOnChange } from './useRefreshOnChange';

export interface ExchangeStatus {
  exchange: ExchangeType;
  label: string;
  connected: boolean;
  keyHint: string | null;
  verifiedAt: string | null;
  permissions: {
    spotTrading: boolean;
    withdrawalsEnabled: boolean;
    /** The exchange gives us no way to see withdrawal permission; the owner confirmed the key is trade-only. */
    withdrawalsUnknown?: boolean;
    ipRestricted: boolean;
  } | null;
  /** Whether orders on this exchange are switched on for this server. */
  ordersEnabled: boolean;
  /** Whether this version has an adapter for the exchange. */
  available: boolean;
  needsPassphrase: boolean;
  ready: { database: boolean; masterKey: boolean };
  warning?: string;
}

const listeners = new Set<() => void>();

/** Call after connecting or disconnecting so every mounted status reader (top bar, pages) refreshes now. */
export const notifyExchangeStatusChanged = () => listeners.forEach((refresh) => refresh());

function useNotified(refresh: () => Promise<void>) {
  useEffect(() => {
    const run = () => void refresh();
    listeners.add(run);
    return () => {
      listeners.delete(run);
    };
  }, [refresh]);
}

/** One exchange's connection status (Binance by default). */
export function useExchangeStatus(exchange: ExchangeType = 'binance') {
  const resource = useResource<ExchangeStatus>(
    (signal) => apiFetch(`/api/settings/exchanges/${exchange}`, { signal }),
    { intervalMs: 15_000 },
  );
  useRefreshOnChange(resource, exchange);
  useNotified(resource.refresh);
  return resource;
}

/** All four exchanges at once: the picker, the top bar and the pages that need "which can trade". */
export function useExchangeStatuses() {
  const resource = useResource<ExchangeStatus[]>((signal) => apiFetch('/api/settings/exchanges', { signal }), {
    intervalMs: 15_000,
  });
  useNotified(resource.refresh);
  return resource;
}
