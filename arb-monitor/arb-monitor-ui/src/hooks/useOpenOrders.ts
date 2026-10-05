'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
import { useRefreshOnChange } from './useRefreshOnChange';

export interface OpenOrder {
  id: string;
  symbol?: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  size: number;
  price?: number;
  filledSize: number;
  status: string;
  createdAt: string;
}

/** Open orders straight from the exchange. There is no client-side order store to drift out of sync. */
export function useOpenOrders(enabled = true, exchange: ExchangeType = 'binance') {
  const resource = useResource<OpenOrder[]>(
    (signal) => apiFetch(`/api/trades/orders?exchange=${exchange}`, { signal }),
    { intervalMs: 5_000, enabled },
  );
  useRefreshOnChange(resource, exchange);
  return resource;
}
