/** Most symbols one open-orders listing asks an exchange about, so a long history never turns one refresh into a flood. */
export const MAX_SYMBOLS_PER_LISTING = 20;

const PLAIN_SYMBOL = /^[A-Z0-9]{5,20}$/;

/** The app's own symbol form (BTCUSDT): the only thing an adapter will put into a request. */
export const isPlainSymbol = (s: string): boolean => PLAIN_SYMBOL.test(s);

/**
 * The symbols a listing should ask about: the ones given (deduplicated, usable only, capped), or the adapter's
 * default symbol when none are given or none are usable, which is exactly what the adapters did before.
 */
export function symbolsToQuery(symbols: string[] | undefined, fallback: string): string[] {
  const usable = [...new Set((symbols ?? []).filter(isPlainSymbol))].slice(0, MAX_SYMBOLS_PER_LISTING);
  return usable.length > 0 ? usable : [fallback];
}
