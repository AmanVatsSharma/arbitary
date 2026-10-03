'use client';

import { apiFetch } from '../lib/api';
import type { RawBalance } from '../lib/balances';
import { useResource } from '../lib/use-resource';

export interface PortfolioSummary {
  totalValue: number;
  byExchange: Array<{
    exchange: string;
    balances: Record<string, RawBalance>;
    estimatedValue: number;
    unvaluedAssets?: string[];
    updatedAt: string;
  }>;
}

/** Live Binance balances valued with real Binance prices. Only polls when `enabled` (i.e. connected). */
export const useAccount = (enabled = true) =>
  useResource<PortfolioSummary>((signal) => apiFetch('/api/portfolio/summary', { signal }), {
    intervalMs: 15_000,
    enabled,
  });
