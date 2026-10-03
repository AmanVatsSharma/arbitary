'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface AuditEntry {
  id: number;
  at: string;
  /** Masked by the server (last IPv4 octet / IPv6 tail hidden). */
  ip: string | null;
  action: string;
  outcome: 'ok' | 'rejected' | 'error';
  detail: Record<string, unknown>;
}

export const useAudit = () => useResource<AuditEntry[]>((signal) => apiFetch('/api/settings/audit', { signal }));
