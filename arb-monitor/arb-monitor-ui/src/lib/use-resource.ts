'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { ApiError } from './api';
import { initialResource, resourceReducer, ResourceState } from './resource-reducer';

export interface Resource<T> extends ResourceState<T> {
  refresh: () => Promise<void>;
}

/** Loads on mount and every `intervalMs`; keeps the last good data when a refresh fails. */
export function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  opts: { intervalMs?: number; enabled?: boolean } = {},
): Resource<T> {
  const { intervalMs, enabled = true } = opts;
  const [state, dispatch] = useReducer(resourceReducer<T>, undefined, initialResource<T>);
  const loadRef = useRef(load);
  loadRef.current = load;
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    try {
      const data = await loadRef.current(c.signal);
      if (!c.signal.aborted) dispatch({ type: 'success', data, at: Date.now() });
    } catch (e) {
      if (c.signal.aborted || (e as Error)?.name === 'AbortError') return;
      dispatch({
        type: 'failure',
        error: e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Could not reach the server.'),
      });
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const id = intervalMs ? setInterval(() => void refresh(), intervalMs) : null;
    return () => {
      if (id) clearInterval(id);
      controller.current?.abort();
    };
  }, [enabled, intervalMs, refresh]);

  return { ...state, refresh };
}
