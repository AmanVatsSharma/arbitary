import type { OrderSide, OrderType } from '@arb-monitor/shared-types';

export type OrderRequestErrorCode =
  | 'exchange_not_supported'
  | 'symbol_required'
  | 'symbol_invalid'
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
  symbol: string;
  side: OrderSide;
  type: OrderType;
  size: number;
  price?: number;
}

const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;

/**
 * Validates an untrusted order request. `exchange`, if present, must be `binance`
 * (the only execution venue); the symbol is explicit and exact (no normalising).
 */
export function parseOrderRequest(input: {
  exchange?: unknown;
  symbol?: unknown;
  side?: unknown;
  type?: unknown;
  size?: unknown;
  price?: unknown;
}): ParsedOrderRequest {
  if (input.exchange !== undefined && input.exchange !== null && input.exchange !== 'binance') {
    throw new OrderRequestError(
      'exchange_not_supported',
      'Orders can only be placed on Binance; the other exchanges are price feeds only.',
    );
  }
  if (typeof input.symbol !== 'string' || input.symbol.length === 0) {
    throw new OrderRequestError('symbol_required', 'A symbol such as BTCUSDT is required.');
  }
  if (!SYMBOL_RE.test(input.symbol)) {
    throw new OrderRequestError('symbol_invalid', `"${input.symbol}" is not a valid Binance symbol (example: BTCUSDT).`);
  }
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
    return { symbol: input.symbol, side: input.side, type, size: input.size, price: input.price };
  }
  return { symbol: input.symbol, side: input.side, type, size: input.size };
}
