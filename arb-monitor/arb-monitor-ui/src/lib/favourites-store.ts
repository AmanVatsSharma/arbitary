import { FAVOURITES_STORAGE_KEY, parseStored, toggleFavourite } from './watchlist';

/** The two storage calls the store needs, so a test (or a browser with storage switched off) can stand in. */
export type FavouritesStorage = Pick<Storage, 'getItem' | 'setItem'>;

export interface FavouritesStore {
  /** The same array until something changes, as React's external-store contract requires. */
  getSnapshot: () => readonly string[];
  subscribe: (listener: () => void) => () => void;
  toggle: (key: string) => void;
  /** Re-reads storage (another tab changed it) and notifies when the list differs. */
  reload: () => void;
}

/**
 * Favourite instruments shared by every picker on the page. They live in the browser only: a convenience of whoever
 * is looking, with no money and no secrets in it. A browser that cannot read or write storage still gets a working
 * list for the life of the page.
 */
export function createFavouritesStore(storage: FavouritesStorage | null): FavouritesStore {
  const read = (): string[] => {
    try {
      return parseStored(storage ? storage.getItem(FAVOURITES_STORAGE_KEY) : null);
    } catch {
      return [];
    }
  };

  let current: readonly string[] = read();
  const listeners = new Set<() => void>();
  const notify = () => listeners.forEach((l) => l());

  return {
    getSnapshot: () => current,
    subscribe(listener) {
      listeners.add(listener);
      return () => {
        listeners.delete(listener);
      };
    },
    toggle(key) {
      current = toggleFavourite(current, key);
      try {
        storage?.setItem(FAVOURITES_STORAGE_KEY, JSON.stringify(current));
      } catch {
        /* the list still works for this page view */
      }
      notify();
    },
    reload() {
      const next = read();
      if (next.length === current.length && next.every((k, i) => k === current[i])) return;
      current = next;
      notify();
    },
  };
}

let browserStore: FavouritesStore | null = null;

/** The one store for this browser tab, created on first use (never during server rendering). */
export function getBrowserFavouritesStore(): FavouritesStore {
  if (!browserStore) {
    let storage: FavouritesStorage | null = null;
    try {
      storage = typeof window === 'undefined' ? null : window.localStorage;
    } catch {
      storage = null; // reading window.localStorage itself can throw when storage is blocked
    }
    browserStore = createFavouritesStore(storage);
    if (typeof window !== 'undefined') {
      window.addEventListener('storage', (e) => {
        if (e.key === FAVOURITES_STORAGE_KEY) browserStore?.reload();
      });
    }
  }
  return browserStore;
}
