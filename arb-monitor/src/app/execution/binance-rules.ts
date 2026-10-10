import { floorToStep, roundToStep } from './venues/steps';
import { OrderNotSentError } from './venues/venue';

/*
 * Binance's per-symbol trading rules (from the public `exchangeInfo?symbol=` call) and how an order is fitted to them.
 * Before this existed every limit price was cut to 2 decimals and every size to 8, which is right for BTCUSDT and
 * wrong for almost everything else: a DOGE limit at 0.0862 was sent as 0.09, a perfectly valid price, so it was
 * ACCEPTED at the wrong price. Like the other three adapters, a symbol whose rules cannot be read is not traded.
 */

export interface BinanceRules {
  symbol: string;
  /** Prices must be a multiple of this ("0.00001000"). */
  tickSize: string;
  /** Sizes must be a multiple of this ("1.00000000"). */
  stepSize: string;
  /** A different size step for market orders, when the exchange sets one (it often sends 0, meaning "same"). */
  marketStepSize: string | null;
  minQty: number;
  minPrice: number;
  maxPrice: number;
  /** Smallest order value in the quote asset, or null when there is none. */
  minNotional: number | null;
  orderTypes: string[];
}

const DECIMAL = /^\d+(\.\d+)?$/;

const unreadable = (symbol: string) => new OrderNotSentError(`Binance's trading rules for ${symbol} are unavailable or unreadable; nothing was sent.`);
const positiveDecimal = (v: unknown): string | null => (typeof v === 'string' && DECIMAL.test(v) && parseFloat(v) > 0 ? v : null);
const number = (v: unknown): number | null => (typeof v === 'string' && DECIMAL.test(v) ? parseFloat(v) : null);

/** Reads `exchangeInfo?symbol=X`. Throws OrderNotSentError (so nothing is sent) when the symbol is not trading or the rules are not readable. */
export function parseBinanceRules(body: unknown, symbol: string): BinanceRules {
  const symbols = typeof body === 'object' && body !== null ? (body as { symbols?: unknown }).symbols : undefined;
  const s = Array.isArray(symbols) ? (symbols[0] as Record<string, unknown> | undefined) : undefined;
  if (!s || typeof s !== 'object' || s.symbol !== symbol) throw unreadable(symbol);
  if (s.status !== 'TRADING') throw new OrderNotSentError(`Binance is not trading ${symbol} right now (${String(s.status)}); nothing was sent.`);

  const filters = new Map<string, Record<string, unknown>>();
  if (Array.isArray(s.filters)) for (const f of s.filters) if (f && typeof f === 'object' && typeof (f as { filterType?: unknown }).filterType === 'string') filters.set((f as { filterType: string }).filterType, f as Record<string, unknown>);

  const price = filters.get('PRICE_FILTER');
  const lot = filters.get('LOT_SIZE');
  const tickSize = positiveDecimal(price?.tickSize);
  const stepSize = positiveDecimal(lot?.stepSize);
  const minQty = number(lot?.minQty);
  const minPrice = number(price?.minPrice);
  const maxPriceRaw = number(price?.maxPrice);
  if (!tickSize || !stepSize || minQty === null || minPrice === null || maxPriceRaw === null) throw unreadable(symbol);

  const notional = filters.get('NOTIONAL') ?? filters.get('MIN_NOTIONAL');
  return {
    symbol,
    tickSize,
    stepSize,
    marketStepSize: positiveDecimal(filters.get('MARKET_LOT_SIZE')?.stepSize),
    minQty,
    minPrice,
    maxPrice: maxPriceRaw > 0 ? maxPriceRaw : Infinity, // 0 means "no upper limit"
    minNotional: number(notional?.minNotional),
    orderTypes: Array.isArray(s.orderTypes) ? s.orderTypes.map(String) : [],
  };
}

/** The size and price to send: floored to the lot step, rounded to the tick, and refused if they break a minimum. */
export function applyBinanceRules(
  rules: BinanceRules,
  order: { type: 'market' | 'limit'; size: number; price?: number },
): { quantity: string; price?: string } {
  const type = order.type === 'market' ? 'MARKET' : 'LIMIT';
  if (!rules.orderTypes.includes(type)) {
    throw new OrderNotSentError(`Binance does not offer ${type} orders for ${rules.symbol}; nothing was sent.`);
  }
  const step = type === 'MARKET' && rules.marketStepSize ? rules.marketStepSize : rules.stepSize;
  const quantity = floorToStep(order.size, step);
  const qty = Number(quantity);
  if (!(qty > 0) || qty < rules.minQty) {
    throw new OrderNotSentError(`The size ${order.size} is below Binance's smallest step or minimum for ${rules.symbol} (${rules.minQty}); nothing was sent.`);
  }
  if (type === 'MARKET') return { quantity };

  const price = roundToStep(order.price as number, rules.tickSize);
  const p = Number(price);
  if (!(p > 0) || p < rules.minPrice || p > rules.maxPrice) {
    throw new OrderNotSentError(`The price ${order.price} is outside what Binance accepts for ${rules.symbol} (${rules.minPrice} to ${Number.isFinite(rules.maxPrice) ? rules.maxPrice : 'no limit'}); nothing was sent.`);
  }
  if (rules.minNotional !== null && p * qty < rules.minNotional) {
    throw new OrderNotSentError(`The order is worth ${(p * qty).toFixed(2)}, under Binance's minimum of ${rules.minNotional} for ${rules.symbol}; nothing was sent.`);
  }
  return { quantity, price };
}
