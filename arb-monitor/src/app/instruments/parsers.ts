import type { CatalogEntry, PriceRow } from './types';

/*
 * Pure parsers: an exchange's public response in, rows out. They never throw (a changed or error response yields
 * nothing, and the service then ages the data out and the guardrail fails closed) and they never default a missing
 * number: a row without a usable bid and ask is dropped, not guessed.
 *
 * Provenance: Binance, MEXC and KuCoin shapes were captured live on 2026-10-10. OKX's come from CCXT's parser only
 * (okx.com was unreachable from the dev machine), so treat them as unverified until read once from the server.
 * Bitget's were captured live on 2026-10-13 (public endpoints, no key).
 */

/** The app's own symbol form: base asset plus USDT, no separator. */
const USDT_SYMBOL = /^[A-Z0-9]{2,15}USDT$/;

type Row = Record<string, unknown>;

const rows = (v: unknown): Row[] => (Array.isArray(v) ? v.filter((x): x is Row => typeof x === 'object' && x !== null) : []);
const field = (v: unknown, key: string): unknown => (typeof v === 'object' && v !== null ? (v as Row)[key] : undefined);
const text = (v: unknown): string => (typeof v === 'string' ? v : '');
const dashless = (s: string): string => s.replace('-', '');

function positive(v: unknown): number | null {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
}

function priceRow(symbol: string, bid: unknown, ask: unknown, volume?: unknown): PriceRow | null {
  const b = positive(bid);
  const a = positive(ask);
  if (!USDT_SYMBOL.test(symbol) || b === null || a === null || a < b) return null;
  const v = positive(volume);
  return v === null ? { symbol, bid: b, ask: a } : { symbol, bid: b, ask: a, volume24hUsd: v };
}

function entry(symbol: string, base: unknown): CatalogEntry | null {
  const b = text(base);
  return USDT_SYMBOL.test(symbol) && b !== '' ? { symbol, base: b } : null;
}

const compact = <T>(list: Array<T | null>): T[] => list.filter((x): x is T => x !== null);

/** Binance and MEXC share the book-ticker and 24h-ticker shapes. */
function bookTickers(body: unknown): PriceRow[] {
  return compact(rows(body).map((r) => priceRow(text(r.symbol), r.bidPrice, r.askPrice)));
}

function quoteVolumes(body: unknown): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of rows(body)) {
    const symbol = text(r.symbol);
    const v = positive(r.quoteVolume);
    if (USDT_SYMBOL.test(symbol) && v !== null) out.set(symbol, v);
  }
  return out;
}

// ---------------------------------------------------------------- Binance

export function parseBinanceCatalog(body: unknown): CatalogEntry[] {
  return compact(
    rows(field(body, 'symbols'))
      .filter((s) => s.status === 'TRADING' && s.quoteAsset === 'USDT' && s.isSpotTradingAllowed !== false)
      .map((s) => entry(text(s.symbol), s.baseAsset)),
  );
}

export const parseBinancePrices = bookTickers;
export const parseBinanceVolumes = quoteVolumes;

// ------------------------------------------------------------------- MEXC

export function parseMexcCatalog(body: unknown): CatalogEntry[] {
  return compact(
    rows(field(body, 'symbols'))
      .filter((s) => String(s.status) === '1' && s.quoteAsset === 'USDT' && s.isSpotTradingAllowed !== false)
      .map((s) => entry(text(s.symbol), s.baseAsset)),
  );
}

export const parseMexcPrices = bookTickers;
export const parseMexcVolumes = quoteVolumes;

// ----------------------------------------------------------------- KuCoin

export function parseKucoinCatalog(body: unknown): CatalogEntry[] {
  return compact(
    rows(field(body, 'data'))
      .filter((s) => s.enableTrading === true && s.quoteCurrency === 'USDT')
      .map((s) => entry(dashless(text(s.symbol)), s.baseCurrency)),
  );
}

/** `buy` is the best bid and `sell` the best ask; `volValue` is the 24h traded value in the quote currency. */
export function parseKucoinPrices(body: unknown): PriceRow[] {
  return compact(rows(field(field(body, 'data'), 'ticker')).map((t) => priceRow(dashless(text(t.symbol)), t.buy, t.sell, t.volValue)));
}

// ----------------------------------------------------------------- Bitget

/** `status` is "online" or "halt"; `symbol` is already in the app's form (BTCUSDT) and `baseCoin` is the asset. */
export function parseBitgetCatalog(body: unknown): CatalogEntry[] {
  return compact(
    rows(field(body, 'data'))
      .filter((s) => s.status === 'online' && s.quoteCoin === 'USDT')
      .map((s) => entry(text(s.symbol), s.baseCoin)),
  );
}

/** One call for all symbols: `bidPr` and `askPr` are the best prices, `usdtVolume` the 24h traded value in USDT. */
export function parseBitgetPrices(body: unknown): PriceRow[] {
  return compact(rows(field(body, 'data')).map((t) => priceRow(text(t.symbol), t.bidPr, t.askPr, t.usdtVolume)));
}

// -------------------------------------------------------------------- OKX

export function parseOkxCatalog(body: unknown): CatalogEntry[] {
  return compact(
    rows(field(body, 'data'))
      .filter((s) => s.state === 'live' && s.quoteCcy === 'USDT')
      .map((s) => entry(dashless(text(s.instId)), s.baseCcy)),
  );
}

/** `volCcy24h` is the 24h volume in the quote currency for spot instruments (CCXT maps it to quoteVolume). */
export function parseOkxPrices(body: unknown): PriceRow[] {
  return compact(rows(field(body, 'data')).map((t) => priceRow(dashless(text(t.instId)), t.bidPx, t.askPx, t.volCcy24h)));
}
