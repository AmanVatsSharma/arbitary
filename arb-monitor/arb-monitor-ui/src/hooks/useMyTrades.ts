'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface MyTrade {
  id: string;
  orderId: string;
  price: number;
  qty: number;
  quoteQty: number;
  commission: number;
  commissionAsset: string;
  side: 'buy' | 'sell';
  time: string;
}

/** Recent executed trades on the connected Binance account. Only polls when `enabled` (i.e. connected). */
export const useMyTrades = (enabled = true) =>
  useResource<MyTrade[]>((signal) => apiFetch('/api/execution/my-trades?limit=30', { signal }), {
    intervalMs: 20_000,
    enabled,
  });
