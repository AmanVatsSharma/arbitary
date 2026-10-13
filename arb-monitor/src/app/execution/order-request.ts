import type { ExchangeType, OrderSide, OrderType } from '@arb-monitor/shared-types';

export type OrderRequestErrorCode =
  | 'exchange_not_supported'
  | 'symbol_required'
  | 'symbol_invalid'
  | 'symbol_unsupported'
  | 'side_invalid'
  | 'type_invalid'
  | 'size_invalid'
  | 'price_invalid';

export class OrderRequestError extends Error {
  constructor(
    readonly code: OrderRequestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OrderRequestError';
  }
}

export interface ParsedOrderRequest {
  exchange: ExchangeType;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  size: number;
  price?: number;
}

const EXCHANGES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];
const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;
/** OKX and KuCoin write BTC-USDT; we map BTCUSDT to it, which only works for USDT-quoted symbols. */
const USDT_QUOTED_RE = /^[A-Z0-9]{2,15}USDT$/;
const NEEDS_USDT: Partial<Record<ExchangeType, string>> = { okx: 'OKX', kucoin: 'KuCoin' };

/**
 * Validates a symbol on its own (for example the market of an order being cancelled), with the same rules a new
 * order's symbol must meet on that exchange: the app's plain form, and USDT-quoted on OKX and KuCoin.
 */
export function parseSymbolOnly(exchange: ExchangeType, symbol: unknown): string {
  if (typeof symbol !== 'string' || !SYMBOL_RE.test(symbol)) {
    throw new OrderRequestError('symbol_invalid', `"${String(symbol)}" is not a valid symbol (example: BTCUSDT).`);
  }
  const needsUsdt = NEEDS_USDT[exchange];
  if (needsUsdt && !USDT_QUOTED_RE.test(symbol)) {
    throw new OrderRequestError(
      'symbol_unsupported',
      `${needsUsdt} orders support symbols quoted in USDT, for example BTCUSDT.`,
    );
  }
  return symbol;
}

/**
 * Validates an untrusted order request. `exchange`, if present, must be one of the four venues
 * (absent means binance); the symbol is explicit and exact (no normalising).
 */
export function parseOrderRequest(input: {
  exchange?: unknown;
  symbol?: unknown;
  side?: unknown;
  type?: unknown;
  size?: unknown;
  price?: unknown;
}): ParsedOrderRequest {
  let exchange: ExchangeType = 'binance';
  if (input.exchange !== undefined && input.exchange !== null) {
    if (typeof input.exchange !== 'string' || !EXCHANGES.includes(input.exchange as ExchangeType)) {
      throw new OrderRequestError(
        'exchange_not_supported',
        'Unknown exchange. Orders can be placed on binance, okx, kucoin or mexc.',
      );
    }
    exchange = input.exchange as ExchangeType;
  }
  if (typeof input.symbol !== 'string' || input.symbol.length === 0) {
    throw new OrderRequestError('symbol_required', 'A symbol such as BTCUSDT is required.');
  }
  parseSymbolOnly(exchange, input.symbol);
  if (input.side !== 'buy' && input.side !== 'sell') {
    throw new OrderRequestError('side_invalid', 'Side must be "buy" or "sell".');
  }
  const type = input.type === undefined ? 'limit' : input.type;
  if (type !== 'market' && type !== 'limit') {
    throw new OrderRequestError('type_invalid', 'Type must be "market" or "limit".');
  }
  if (typeof input.size !== 'number' || !Number.isFinite(input.size) || input.size <= 0) {
    throw new OrderRequestError('size_invalid', 'Size must be a positive number.');
  }
  if (type === 'limit') {
    if (typeof input.price !== 'number' || !Number.isFinite(input.price) || input.price <= 0) {
      throw new OrderRequestError('price_invalid', 'Limit orders need a positive price.');
    }
    return { exchange, symbol: input.symbol, side: input.side, type, size: input.size, price: input.price };
  }
  return { exchange, symbol: input.symbol, side: input.side, type, size: input.size };
}
