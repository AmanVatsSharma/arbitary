'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface OrderLimits {
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
}

export const useLimits = () => useResource<OrderLimits>((signal) => apiFetch('/api/settings/limits', { signal }));
