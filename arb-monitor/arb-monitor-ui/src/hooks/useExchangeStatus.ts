'use client';

import { useEffect } from 'react';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface ExchangeStatus {
  exchange: 'binance';
  connected: boolean;
  keyHint: string | null;
  verifiedAt: string | null;
  permissions: { spotTrading: boolean; withdrawalsEnabled: boolean; ipRestricted: boolean } | null;
  ready: { database: boolean; masterKey: boolean };
  warning?: string;
}

const listeners = new Set<() => void>();

/** Call after connecting or disconnecting so every mounted status reader (top bar, pages) refreshes now. */
export const notifyExchangeStatusChanged = () => listeners.forEach((refresh) => refresh());

export function useExchangeStatus() {
  const resource = useResource<ExchangeStatus>((signal) => apiFetch('/api/settings/exchange', { signal }), {
    intervalMs: 15_000,
  });
  const { refresh } = resource;
  useEffect(() => {
    listeners.add(refresh);
    return () => {
      listeners.delete(refresh);
    };
  }, [refresh]);
  return resource;
}
