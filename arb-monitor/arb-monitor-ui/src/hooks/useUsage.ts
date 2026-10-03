'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface Usage {
  spentTodayUsd: number;
  windowStart: string;
}

export const useUsage = () =>
  useResource<Usage>((signal) => apiFetch('/api/settings/usage', { signal }), { intervalMs: 10_000 });
