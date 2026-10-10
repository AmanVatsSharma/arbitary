import { ApiError } from './api';

export interface UserFacingError {
  title: string;
  detail: string;
  severity: 'error' | 'warning';
  action?: { label: string; href: string };
}

const TITLES: Record<string, string> = {
  exchange_rejected: 'The exchange rejected the order',
  withdrawals_enabled: 'This key can withdraw funds',
  cannot_trade: 'This key cannot trade',
  binance_rejected: 'Binance rejected the key',
  binance_unreachable: 'Binance is unreachable',
  database_unavailable: 'Service unavailable',
  master_key_missing: 'Key storage is not configured',
  network_error: 'Network error',
  busy: 'Service busy',
  exchange_not_enabled: 'Orders are switched off',
  pair_insufficient_balance: 'Not enough balance',
  pair_balance_unknown: 'Balance unavailable',
  pair_negative_edge: 'Expected result is negative',
  pair_same_exchange: 'Invalid order',
  pair_policy_invalid: 'Invalid order',
  exchange_not_available: 'Not available yet',
  unknown_exchange: 'Unknown exchange',
  confirm_trade_only: 'Confirmation needed',
  key_rejected: 'The exchange rejected the key',
  exchange_unreachable: 'Exchange is unreachable',
  symbol_unsupported: 'Invalid order',
  exchange_not_supported: 'Invalid order',
  symbol_required: 'Invalid order',
  symbol_invalid: 'Invalid order',
  side_invalid: 'Invalid order',
  type_invalid: 'Invalid order',
  size_invalid: 'Invalid order',
  price_invalid: 'Invalid order',
  invalid_input: 'Invalid input',
  invalid_limits: 'Invalid input',
  base_url_not_allowed: 'Invalid input',
  market_data_unavailable: 'Market data unavailable',
  market_data_disabled: 'Market data is switched off',
  catalog_unavailable: 'Prices unavailable',
  instrument_not_found: 'Not listed',
};

/** Server failures that are decided before any order is sent to Binance, so retrying cannot double-trade. */
const CERTAIN_NOT_SENT = new Set(['database_unavailable', 'master_key_missing', 'exchange_rejected']);

/**
 * True when an order request failed in a way that may still have placed the order: the connection
 * dropped after sending, Binance timed out, or the server failed in an unclassified way. In that
 * case the user must check Binance before trying again.
 */
export function isOutcomeUncertain(err: ApiError): boolean {
  if (err.code === 'network_error' || err.code === 'exchange_unconfirmed') return true;
  return err.status >= 500 && !CERTAIN_NOT_SENT.has(err.code);
}

/** Turns any thrown value into text a client can act on. Never leaks stack traces or unknown objects. */
export function describeError(err: unknown): UserFacingError {
  if (!(err instanceof ApiError)) {
    return { title: 'Something went wrong', detail: 'An unexpected error occurred. Please try again.', severity: 'error' };
  }
  if (err.code === 'exchange_not_connected') {
    // The server names the exchange: "Connect OKX in Settings before placing orders."
    const named = /Connect (.+?) in Settings/.exec(err.message);
    const label = named ? named[1] : 'The exchange';
    return {
      title: `${label} is not connected`,
      detail: named ? err.message : 'Connect your API keys in Settings to trade.',
      severity: 'error',
      action: { label: 'Open Settings', href: '/settings' },
    };
  }
  if (err.code === 'order_limits_exceeded') {
    return {
      title: 'Order blocked by your limits',
      detail: err.violations.length ? err.violations.join('; ') : err.message,
      severity: 'error',
    };
  }
  if (err.code === 'exchange_unconfirmed') {
    return { title: 'Order not confirmed', detail: err.message, severity: 'warning' };
  }
  return { title: TITLES[err.code] ?? 'Request failed', detail: err.message, severity: 'error' };
}

/** One line for a chip or an overlay: the server's own sentence when it is short ("OKX: timed out after 10000 ms"), else the title. */
export function shortReason(err: unknown): string {
  const d = describeError(err);
  return err instanceof ApiError && d.detail.length > 0 && d.detail.length <= 80 ? d.detail : d.title;
}
