import { ApiError } from './api';
import { initialResource, resourceReducer } from './resource-reducer';

const err = new ApiError(503, 'database_unavailable', 'down');

describe('resourceReducer', () => {
  it('starts loading with no data', () => {
    expect(initialResource<number>()).toEqual({ data: null, error: null, loading: true, updatedAt: null });
  });
  it('stores data and clears any error on success', () => {
    const s = resourceReducer(initialResource<number>(), { type: 'success', data: 5, at: 100 });
    expect(s).toEqual({ data: 5, error: null, loading: false, updatedAt: 100 });
  });
  it('keeps the last good data (stale) when a refresh fails, and exposes the error', () => {
    const ok = resourceReducer(initialResource<number>(), { type: 'success', data: 5, at: 100 });
    const failed = resourceReducer(ok, { type: 'failure', error: err });
    expect(failed).toMatchObject({ data: 5, error: err, loading: false, updatedAt: 100 });
  });
  it('a later success clears the error', () => {
    const failed = resourceReducer(initialResource<number>(), { type: 'failure', error: err });
    expect(resourceReducer(failed, { type: 'success', data: 1, at: 2 }).error).toBeNull();
  });
});
