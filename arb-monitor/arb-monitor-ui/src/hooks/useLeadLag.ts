'use client';

import type { ChartSeries, FollowParams, FollowStudy, LeadLagOverview } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { Resource, useResource } from '../lib/use-resource';
import { useRefreshOnChange } from './useRefreshOnChange';

/** Who leads, how sure we are, and feed health. Read-only public market analytics. */
export function useLeadLagOverview(windowSec: number, binMs: number): Resource<LeadLagOverview> {
  const r = useResource<LeadLagOverview>(
    (signal) => apiFetch(`/api/analytics/overview?windowSec=${windowSec}&binMs=${binMs}`, { signal }),
    { intervalMs: 2_000 },
  );
  useRefreshOnChange(r, `${windowSec}:${binMs}`);
  return r;
}

/** Aligned price series for the charts; `points` sets the resolution (a short window gives a fine time step). */
export function useChartSeries(windowSec: number, points: number, intervalMs: number): Resource<ChartSeries> {
  const r = useResource<ChartSeries>(
    (signal) => apiFetch(`/api/analytics/series?windowSec=${windowSec}&points=${points}`, { signal }),
    { intervalMs },
  );
  useRefreshOnChange(r, `${windowSec}:${points}`);
  return r;
}

export function followQueryString(p: FollowParams): string {
  const q = new URLSearchParams({
    leader: p.leader,
    follower: p.follower,
    thresholdBps: String(p.thresholdBps),
    triggerWindowMs: String(p.triggerWindowMs),
    latencyMs: String(p.latencyMs),
    holdMs: String(p.holdMs),
    feeBpsPerSide: String(p.feeBpsPerSide),
    windowSec: String(p.windowSec),
  });
  return q.toString();
}

/** The "can we follow it?" simulation for the chosen leader, follower and costs. */
export function useFollowStudy(params: FollowParams): Resource<FollowStudy> {
  const qs = followQueryString(params);
  const r = useResource<FollowStudy>((signal) => apiFetch(`/api/analytics/follow?${qs}`, { signal }), {
    intervalMs: 4_000,
  });
  useRefreshOnChange(r, qs);
  return r;
}
