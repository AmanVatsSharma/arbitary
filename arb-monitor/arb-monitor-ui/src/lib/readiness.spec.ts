import type { ExchangeStatus } from '../hooks/useExchangeStatus';
import { readinessRows, readinessSummary } from './readiness';

const status = (exchange: ExchangeStatus['exchange'], over: Partial<ExchangeStatus> = {}): ExchangeStatus => ({
  exchange,
  label: exchange,
  connected: false,
  keyHint: null,
  verifiedAt: null,
  permissions: null,
  ordersEnabled: false,
  available: true,
  needsPassphrase: false,
  ready: { database: true, masterKey: true },
  ...over,
});

describe('readinessRows', () => {
  it('always lists the four exchanges in the fixed order, even before the statuses have loaded', () => {
    expect(readinessRows(null).map((r) => r.exchange)).toEqual(['binance', 'okx', 'kucoin', 'mexc']);
    expect(readinessRows(null).every((r) => r.state === 'unknown')).toBe(true);
  });

  it('is ready only with a connected key AND orders switched on', () => {
    const rows = readinessRows([status('binance', { connected: true, ordersEnabled: true })]);
    expect(rows[0]).toMatchObject({ exchange: 'binance', state: 'ready', keyConnected: true, ordersOn: true });
  });

  it('says what is missing: the key, the server switch, or both', () => {
    const rows = readinessRows([
      status('binance', { connected: false, ordersEnabled: true }),
      status('okx', { connected: true, ordersEnabled: false }),
      status('kucoin', { connected: false, ordersEnabled: false }),
    ]);
    const by = Object.fromEntries(rows.map((r) => [r.exchange, r]));
    expect(by.binance.state).toBe('needs_key');
    expect(by.binance.next).toMatch(/Connect an API key/);
    expect(by.okx.state).toBe('orders_off');
    expect(by.okx.next).toMatch(/server owner/);
    expect(by.kucoin.state).toBe('needs_both');
  });

  it('names an exchange this version cannot trade as not available', () => {
    const rows = readinessRows([status('mexc', { available: false })]);
    expect(rows.find((r) => r.exchange === 'mexc')?.state).toBe('unavailable');
  });

  it('never calls a key with withdrawals enabled ready: it must be replaced first', () => {
    const rows = readinessRows([
      status('binance', { connected: true, ordersEnabled: true, permissions: { spotTrading: true, withdrawalsEnabled: true, ipRestricted: true } }),
    ]);
    expect(rows[0].state).toBe('key_unsafe');
    expect(rows[0].next).toMatch(/Replace/);
  });

  it('flags a connected key that is not IP-restricted as a warning that still allows trading', () => {
    const rows = readinessRows([
      status('binance', { connected: true, ordersEnabled: true, permissions: { spotTrading: true, withdrawalsEnabled: false, ipRestricted: false } }),
    ]);
    expect(rows[0].state).toBe('ready');
    expect(rows[0].warning).toMatch(/IP/);
  });
});

describe('readinessSummary', () => {
  it('counts how many exchanges can take an order right now', () => {
    const rows = readinessRows([
      status('binance', { connected: true, ordersEnabled: true }),
      status('okx', { connected: true, ordersEnabled: false }),
    ]);
    expect(readinessSummary(rows)).toEqual({ ready: 1, total: 4, text: '1 of 4 exchanges can take an order' });
  });

  it('is calm about zero, and singular for one total never happens (always four)', () => {
    expect(readinessSummary(readinessRows([])).text).toBe('0 of 4 exchanges can take an order');
  });
});
