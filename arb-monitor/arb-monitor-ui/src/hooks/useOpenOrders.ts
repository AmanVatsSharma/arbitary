'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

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

/** Open orders straight from Binance. There is no client-side order store to drift out of sync. */
export const useOpenOrders = (enabled = true) =>
  useResource<OpenOrder[]>((signal) => apiFetch('/api/trades/orders', { signal }), { intervalMs: 5_000, enabled });
