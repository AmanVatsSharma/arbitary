'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface OrderLimits {
  /** Symbols that are always allowed; with `allowAnySymbol` off, the only ones. */
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
  /** Any USDT symbol the exchange lists may be traded, not just `symbols`. */
  allowAnySymbol: boolean;
  /** Market orders are refused when the bid-ask gap is wider than this many basis points. */
  maxSpreadBps: number;
  /** Market orders are refused when the symbol traded less than this many USD in 24 hours (0 is off). */
  minVolume24hUsd: number;
}

export const useLimits = () => useResource<OrderLimits>((signal) => apiFetch('/api/settings/limits', { signal }));
