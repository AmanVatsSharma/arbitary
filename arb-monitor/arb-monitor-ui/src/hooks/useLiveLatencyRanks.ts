'use client';

import { useMemo } from 'react';
import type { LatencySummary } from '@arb-monitor/shared-types';
import { useDashboardState } from '../lib/stream-store';
import { EXCHANGE_META } from '../components/exchange-meta';

export interface LatencyRank {
  exchange: string;
  label: string;
  latencyMs: number;
  status: 'healthy' | 'degraded' | 'down' | 'unknown';
  color: string;
  rank: number;       // 1 = fastest
  deltaFromBest: number; // ms slower than the fastest healthy exchange
}

/**
 * Reads the live latency summary from the SSE stream and returns exchanges
 * ranked by current latency (fastest first).
 *
 * Returns empty array if no data is available yet.
 */
export function useLiveLatencyRanks(): LatencyRank[] {
  const summary = useDashboardState((s) => s.latencySummary);

  return useMemo(() => {
    if (!summary || summary.length === 0) return [];

    // Filter to healthy/degraded (exclude down) and sort by latency
    const healthy = summary
      .filter((s) => s.status !== 'down' && s.currentLatencyMs >= 0)
      .sort((a, b) => a.currentLatencyMs - b.currentLatencyMs);

    const bestLatency = healthy.length > 0 ? healthy[0].currentLatencyMs : 0;

    return summary.map((s) => {
      const meta = EXCHANGE_META[s.exchange] ?? {
        label: s.exchange,
        color: 'var(--accent)',
      };

      const isHealthy = s.status !== 'down' && s.currentLatencyMs >= 0;
      const rank = isHealthy
        ? healthy.findIndex((h) => h.exchange === s.exchange) + 1
        : 999;

      return {
        exchange: s.exchange,
        label: meta.label,
        latencyMs: s.currentLatencyMs,
        status: s.status,
        color: meta.color,
        rank,
        deltaFromBest: isHealthy ? s.currentLatencyMs - bestLatency : 0,
      };
    });
  }, [summary]);
}

/**
 * Returns the fastest healthy exchange for a given pair (or overall if no pair filter).
 * Returns null if no healthy exchange is available.
 */
export function useFastestExchange(pair?: string): LatencyRank | null {
  const ranks = useLiveLatencyRanks();
  const healthy = ranks.filter((r) => r.status !== 'down');

  if (healthy.length === 0) return null;

  // If pair-specific quotes are needed, could filter further here
  // For now, returns overall fastest
  return healthy[0] ?? null;
}
