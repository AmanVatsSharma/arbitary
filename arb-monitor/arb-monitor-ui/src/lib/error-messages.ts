import { ApiError } from './api';

export interface UserFacingError {
  title: string;
  detail: string;
  severity: 'error' | 'warning';
  action?: { label: string; href: string };
}

const TITLES: Record<string, string> = {
  exchange_rejected: 'Binance rejected the order',
  withdrawals_enabled: 'This key can withdraw funds',
  cannot_trade: 'This key cannot trade',
  binance_rejected: 'Binance rejected the key',
  binance_unreachable: 'Binance is unreachable',
  database_unavailable: 'Service unavailable',
  master_key_missing: 'Key storage is not configured',
  network_error: 'Network error',
  busy: 'Service busy',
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
    return {
      title: 'Binance is not connected',
      detail: 'Connect your Binance API keys to trade.',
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
