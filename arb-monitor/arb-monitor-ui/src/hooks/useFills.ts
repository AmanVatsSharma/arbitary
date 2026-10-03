'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface Fill {
  id: string;
  orderId: string;
  exchange: string;
  side: 'buy' | 'sell';
  price: number;
  size: number;
  fee: number;
  feeAsset?: string;
  symbol?: string;
  timestamp: string;
}

/** Fills recorded by this app from real Binance responses (newest first). */
export const useFills = () =>
  useResource<Fill[]>((signal) => apiFetch('/api/trades/fills', { signal }), { intervalMs: 8_000 });
