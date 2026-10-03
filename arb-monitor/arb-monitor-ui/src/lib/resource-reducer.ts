import type { ApiError } from './api';

export interface ResourceState<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  updatedAt: number | null;
}

export type ResourceEvent<T> = { type: 'success'; data: T; at: number } | { type: 'failure'; error: ApiError };

export const initialResource = <T>(): ResourceState<T> => ({ data: null, error: null, loading: true, updatedAt: null });

/** On failure the last good data is kept (stale) and the error is exposed alongside it. */
export function resourceReducer<T>(state: ResourceState<T>, event: ResourceEvent<T>): ResourceState<T> {
  if (event.type === 'success') return { data: event.data, error: null, loading: false, updatedAt: event.at };
  return { ...state, error: event.error, loading: false };
}
