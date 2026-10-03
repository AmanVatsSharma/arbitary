import { statusLabel, statusTone } from './order-status';

describe('order status presentation', () => {
  it('labels every known status', () => {
    expect(statusLabel('partially_filled')).toBe('Partially filled');
    expect(statusLabel('submitted')).toBe('Open');
    expect(statusLabel('unknown')).toBe('Unconfirmed');
  });

  it('shows an unrecognised status verbatim instead of hiding it', () => {
    expect(statusLabel('expired_in_match')).toBe('expired_in_match');
  });

  it('flags failures and unconfirmed orders, and marks fills', () => {
    expect(statusTone('failed')).toBe('sell');
    expect(statusTone('unknown')).toBe('warn');
    expect(statusTone('cancelled')).toBe('warn');
    expect(statusTone('filled')).toBe('accent');
    expect(statusTone('pending')).toBe('neutral');
  });
});
