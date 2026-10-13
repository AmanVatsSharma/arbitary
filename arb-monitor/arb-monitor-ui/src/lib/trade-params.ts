import type { ExchangeType } from '@arb-monitor/shared-types';
import { isUsdtSymbol } from './instruments';

const EXCHANGES: readonly string[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];

/**
 * The exchange and symbol a /trade link asks for, each null when missing or not valid so the page can fall back
 * to its own defaults. Nothing from the address reaches an order without passing through here (and the ticket's
 * own review step afterwards).
 */
export function parseTradeParams(search: string | URLSearchParams): { exchange: ExchangeType | null; symbol: string | null } {
  const params = typeof search === 'string' ? new URLSearchParams(search) : search;
  const exchange = (params.get('exchange') ?? '').toLowerCase();
  const symbol = (params.get('symbol') ?? '').toUpperCase();
  return {
    exchange: EXCHANGES.includes(exchange) ? (exchange as ExchangeType) : null,
    symbol: isUsdtSymbol(symbol) ? symbol : null,
  };
}

/** The link the instrument browser uses to open the Trade page on one symbol. */
export const buildTradeHref = (exchange: ExchangeType, symbol: string): string =>
  `/trade?exchange=${encodeURIComponent(exchange)}&symbol=${encodeURIComponent(symbol)}`;
