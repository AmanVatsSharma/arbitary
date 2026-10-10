import { ApiError } from './api';
import { describeError, isOutcomeUncertain, shortReason } from './error-messages';

const err = (code: string, message = 'm', violations: string[] = []) => new ApiError(422, code, message, violations);

describe('describeError', () => {
  it('sends the user to Settings and names the exchange that is not connected', () => {
    const d = describeError(err('exchange_not_connected', 'Connect OKX in Settings before placing orders.'));
    expect(d.title).toBe('OKX is not connected');
    expect(d.detail).toBe('Connect OKX in Settings before placing orders.');
    expect(d.action).toEqual({ label: 'Open Settings', href: '/settings' });
  });
  it('still gives a usable message when the server does not name the exchange', () => {
    const d = describeError(err('exchange_not_connected'));
    expect(d.title).toBe('The exchange is not connected');
    expect(d.detail).toBe('Connect your API keys in Settings to trade.');
  });
  it('lists the violated limits', () => {
    const d = describeError(err('order_limits_exceeded', 'ignored', ['over per-order', 'over daily']));
    expect(d.title).toBe('Order blocked by your limits');
    expect(d.detail).toBe('over per-order; over daily');
  });
  it('treats an unconfirmed order as a warning that tells the user to check Binance', () => {
    const d = describeError(err('exchange_unconfirmed', 'It may or may not have been placed'));
    expect(d.severity).toBe('warning');
    expect(d.detail).toMatch(/may or may not have been placed/);
  });
  it.each([
    ['exchange_rejected', 'The exchange rejected the order'],
    ['withdrawals_enabled', 'This key can withdraw funds'],
    ['cannot_trade', 'This key cannot trade'],
    ['binance_rejected', 'Binance rejected the key'],
    ['binance_unreachable', 'Binance is unreachable'],
    ['database_unavailable', 'Service unavailable'],
    ['master_key_missing', 'Key storage is not configured'],
    ['network_error', 'Network error'],
    ['busy', 'Service busy'],
    ['exchange_not_enabled', 'Orders are switched off'],
    ['pair_insufficient_balance', 'Not enough balance'],
    ['pair_balance_unknown', 'Balance unavailable'],
    ['pair_negative_edge', 'Expected result is negative'],
    ['pair_same_exchange', 'Invalid order'],
    ['confirm_trade_only', 'Confirmation needed'],
    ['key_rejected', 'The exchange rejected the key'],
    ['exchange_unreachable', 'Exchange is unreachable'],
    ['symbol_unsupported', 'Invalid order'],
    ['exchange_not_supported', 'Invalid order'],
    ['symbol_required', 'Invalid order'],
    ['invalid_limits', 'Invalid input'],
    ['base_url_not_allowed', 'Invalid input'],
  ])('maps %s to "%s"', (code, title) => {
    expect(describeError(err(code)).title).toBe(title);
  });
  it('shows the backend message for unknown codes', () => {
    expect(describeError(err('something_new', 'Details here'))).toMatchObject({ title: 'Request failed', detail: 'Details here' });
  });

  it('titles the market data and price list failures instead of calling them a generic request failure', () => {
    expect(describeError(err('market_data_unavailable', 'OKX: timed out after 10000 ms')).title).toBe('Market data unavailable');
    expect(describeError(err('market_data_disabled', 'off')).title).toBe('Market data is switched off');
    expect(describeError(err('catalog_unavailable', 'x')).title).toBe('Prices unavailable');
    expect(describeError(err('instrument_not_found', 'x')).title).toBe('Not listed');
  });

  it('gives a one-line reason for chips and overlays: the server sentence when it is short, else the title', () => {
    expect(shortReason(err('market_data_unavailable', 'OKX: timed out after 10000 ms'))).toBe('OKX: timed out after 10000 ms');
    expect(shortReason(err('market_data_unavailable', 'x'.repeat(200)))).toBe('Market data unavailable');
    expect(shortReason(new Error('boom'))).toBe('Something went wrong');
  });
  it('handles non-ApiError values without leaking internals', () => {
    expect(describeError(new Error('secret stack'))).toMatchObject({ title: 'Something went wrong', severity: 'error' });
    expect(describeError('weird').detail).not.toContain('weird');
  });
});

describe('isOutcomeUncertain', () => {
  const at = (status: number, code: string) => new ApiError(status, code, 'm');

  it('is true when the order may have reached Binance', () => {
    expect(isOutcomeUncertain(at(0, 'network_error'))).toBe(true);
    expect(isOutcomeUncertain(at(502, 'exchange_unconfirmed'))).toBe(true);
    expect(isOutcomeUncertain(at(500, 'something_new'))).toBe(true);
    expect(isOutcomeUncertain(at(504, 'gateway_timeout'))).toBe(true);
  });

  it('is false for rejections that happened before anything was sent', () => {
    expect(isOutcomeUncertain(at(409, 'exchange_not_connected'))).toBe(false);
    expect(isOutcomeUncertain(at(422, 'order_limits_exceeded'))).toBe(false);
    expect(isOutcomeUncertain(at(400, 'size_invalid'))).toBe(false);
    expect(isOutcomeUncertain(at(503, 'database_unavailable'))).toBe(false);
    expect(isOutcomeUncertain(at(503, 'master_key_missing'))).toBe(false);
  });

  it('is false for a definitive Binance rejection', () => {
    expect(isOutcomeUncertain(at(502, 'exchange_rejected'))).toBe(false);
  });
});
