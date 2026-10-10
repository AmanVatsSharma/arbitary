'use client';

import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface ServerIp {
  /** The IPv4 address exchanges see when this server calls them: the one for an API key's IP whitelist. */
  ipv4: string | null;
  source: 'configured' | 'lookup' | null;
  checkedAt: string | null;
  error: string | null;
}

/** Read once per visit: the address does not change while the page is open. */
export const useServerIp = () => useResource<ServerIp>((signal) => apiFetch('/api/settings/server-ip', { signal }));
