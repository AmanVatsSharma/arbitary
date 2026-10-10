'use client';

import { useCallback, useSyncExternalStore } from 'react';
import { getBrowserFavouritesStore } from '../lib/favourites-store';
import { favouriteKey } from '../lib/watchlist';

const NONE: readonly string[] = [];

/**
 * The browser's favourite instruments, shared by every picker on the page. Empty on the server and during
 * hydration, then filled from localStorage; `toggle` stars or unstars one exchange-and-symbol pair.
 */
export function useFavourites() {
  const store = getBrowserFavouritesStore();
  const favourites = useSyncExternalStore(store.subscribe, store.getSnapshot, () => NONE);
  const toggle = useCallback((exchange: string, symbol: string) => store.toggle(favouriteKey(exchange, symbol)), [store]);
  return { favourites, toggle };
}
