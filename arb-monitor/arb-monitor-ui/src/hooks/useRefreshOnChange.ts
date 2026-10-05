'use client';

import { useEffect, useRef } from 'react';
import type { Resource } from '../lib/use-resource';

/** Re-fetch right away when a control changes (the polling interval alone would lag behind the click). */
export function useRefreshOnChange(resource: Resource<unknown>, key: string): void {
  const first = useRef(true);
  const refresh = resource.refresh;
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    void refresh();
  }, [key, refresh]);
}
