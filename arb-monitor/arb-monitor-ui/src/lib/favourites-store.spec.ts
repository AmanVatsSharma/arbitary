import { createFavouritesStore } from './favourites-store';
import { FAVOURITES_STORAGE_KEY } from './watchlist';

/** A storage double that can also misbehave, like a browser in private mode or with storage switched off. */
function fakeStorage(initial?: string, opts: { failWrites?: boolean; failReads?: boolean } = {}) {
  const data = new Map<string, string>();
  if (initial !== undefined) data.set(FAVOURITES_STORAGE_KEY, initial);
  return {
    data,
    getItem: (k: string) => {
      if (opts.failReads) throw new Error('storage disabled');
      return data.get(k) ?? null;
    },
    setItem: (k: string, v: string) => {
      if (opts.failWrites) throw new Error('quota');
      data.set(k, v);
    },
  };
}

describe('createFavouritesStore', () => {
  it('starts from what the browser already holds', () => {
    const store = createFavouritesStore(fakeStorage('["okx:ETHUSDT"]'));
    expect(store.getSnapshot()).toEqual(['okx:ETHUSDT']);
  });

  it('starts empty when there is nothing, the content is broken, or storage cannot be read', () => {
    expect(createFavouritesStore(fakeStorage()).getSnapshot()).toEqual([]);
    expect(createFavouritesStore(fakeStorage('{oops')).getSnapshot()).toEqual([]);
    expect(createFavouritesStore(fakeStorage('[]', { failReads: true })).getSnapshot()).toEqual([]);
    expect(createFavouritesStore(null).getSnapshot()).toEqual([]);
  });

  it('toggles a favourite on and off and saves each change', () => {
    const storage = fakeStorage();
    const store = createFavouritesStore(storage);
    store.toggle('binance:BTCUSDT');
    expect(store.getSnapshot()).toEqual(['binance:BTCUSDT']);
    expect(JSON.parse(storage.data.get(FAVOURITES_STORAGE_KEY) as string)).toEqual(['binance:BTCUSDT']);
    store.toggle('binance:BTCUSDT');
    expect(store.getSnapshot()).toEqual([]);
    expect(JSON.parse(storage.data.get(FAVOURITES_STORAGE_KEY) as string)).toEqual([]);
  });

  it('keeps the same array between changes, so a React selector stays stable', () => {
    const store = createFavouritesStore(fakeStorage('["okx:ETHUSDT"]'));
    expect(store.getSnapshot()).toBe(store.getSnapshot());
    const before = store.getSnapshot();
    store.toggle('mexc:SOLUSDT');
    expect(store.getSnapshot()).not.toBe(before);
  });

  it('tells subscribers about a change, once, and stops after they unsubscribe', () => {
    const store = createFavouritesStore(fakeStorage());
    const listener = jest.fn();
    const unsubscribe = store.subscribe(listener);
    store.toggle('okx:ETHUSDT');
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    store.toggle('okx:SOLUSDT');
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('still works for this page view when the browser refuses to save', () => {
    const store = createFavouritesStore(fakeStorage(undefined, { failWrites: true }));
    expect(() => store.toggle('okx:ETHUSDT')).not.toThrow();
    expect(store.getSnapshot()).toEqual(['okx:ETHUSDT']);
  });

  it('works with no storage at all', () => {
    const store = createFavouritesStore(null);
    store.toggle('okx:ETHUSDT');
    expect(store.getSnapshot()).toEqual(['okx:ETHUSDT']);
  });

  it('picks up a change made in another tab', () => {
    const storage = fakeStorage('["okx:ETHUSDT"]');
    const store = createFavouritesStore(storage);
    const listener = jest.fn();
    store.subscribe(listener);
    storage.data.set(FAVOURITES_STORAGE_KEY, '["mexc:SOLUSDT","okx:ETHUSDT"]');
    store.reload();
    expect(store.getSnapshot()).toEqual(['mexc:SOLUSDT', 'okx:ETHUSDT']);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
