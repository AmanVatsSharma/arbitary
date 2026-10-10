'use client';

import type { ScanResult, ScannerStatus, ShadowPayload } from '@arb-monitor/shared-types';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

/** The scanner re-scans every 3 s, so asking more often would only repeat the answer. */
const LIVE_MS = 3_000;
const SHADOW_MS = 5_000;

export const useScanOpportunities = (opts: { limit: number; minNetBps: number; includeFlagged: boolean }) =>
  useResource<ScanResult>(
    (signal) => apiFetch(`/api/scanner/opportunities?limit=${opts.limit}&minNetBps=${opts.minNetBps}&flagged=${opts.includeFlagged}`, { signal }),
    { intervalMs: LIVE_MS },
  );

export const useShadow = (limit = 100) => useResource<ShadowPayload>((signal) => apiFetch(`/api/scanner/shadow?limit=${limit}`, { signal }), { intervalMs: SHADOW_MS });

export const useScannerStatus = () => useResource<ScannerStatus>((signal) => apiFetch('/api/scanner/status', { signal }), { intervalMs: 15_000 });
