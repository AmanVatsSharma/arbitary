/*
 * Favourite instruments, kept in the browser (not the database): they are a convenience of whoever is looking at
 * the screen, they carry no money and no secrets, and a lost list costs a few clicks. Everything here is pure; the
 * component reads and writes localStorage behind a try/catch.
 */

export const MAX_FAVOURITES = 50;
export const FAVOURITES_STORAGE_KEY = 'arb.favourites.v1';

const KEY = /^(binance|okx|kucoin|mexc|bitget):[A-Z0-9]{2,15}USDT$/;

export const favouriteKey = (exchange: string, symbol: string): string => `${exchange}:${symbol}`;

export const isFavourite = (list: readonly string[], key: string): boolean => list.includes(key);

/** The symbols starred on one exchange, in the order they were starred (most recent first). */
export function favouritesFor(list: readonly string[], exchange: string): string[] {
  const prefix = `${exchange}:`;
  return list.filter((k) => k.startsWith(prefix)).map((k) => k.slice(prefix.length));
}

/** Adds the key at the front (dropping the oldest past the limit) or removes it when it is already there. */
export function toggleFavourite(list: readonly string[], key: string): string[] {
  if (list.includes(key)) return list.filter((k) => k !== key);
  return [key, ...list].slice(0, MAX_FAVOURITES);
}

/** Reads what localStorage held; anything unexpected becomes an empty or shorter list, never an error. */
export function parseStored(raw: string | null): string[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: string[] = [];
  for (const item of parsed) {
    if (typeof item === 'string' && KEY.test(item) && !out.includes(item)) out.push(item);
    if (out.length === MAX_FAVOURITES) break;
  }
  return out;
}

/** Favourites first, each group in its original order (a stable partition, so the volume ranking survives). */
export function sortFavouritesFirst<T>(rows: readonly T[], favourites: readonly string[], keyOf: (row: T) => string): T[] {
  const fav: T[] = [];
  const rest: T[] = [];
  for (const row of rows) (favourites.includes(keyOf(row)) ? fav : rest).push(row);
  return [...fav, ...rest];
}
