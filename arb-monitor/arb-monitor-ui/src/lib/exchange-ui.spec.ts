import type { ExchangeStatus } from '../hooks/useExchangeStatus';
import { connectBody, canSubmitConnection, guidanceFor, notTradableReason, pickerOptions, pickExchange, tradable } from './exchange-ui';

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

const all = (over: Partial<Record<ExchangeStatus['exchange'], Partial<ExchangeStatus>>> = {}): ExchangeStatus[] => [
  status('binance', { ordersEnabled: true, ...over.binance }),
  status('okx', { needsPassphrase: true, available: true, ...over.okx }),
  status('kucoin', { needsPassphrase: true, ...over.kucoin }),
  status('mexc', over.mexc),
];

describe('tradable and the reason an exchange is not', () => {
  it('needs both keys connected and orders switched on', () => {
    expect(tradable(status('binance', { connected: true, ordersEnabled: true }))).toBe(true);
    expect(tradable(status('binance', { connected: true, ordersEnabled: false }))).toBe(false);
    expect(tradable(status('binance', { connected: false, ordersEnabled: true }))).toBe(false);
  });

  it('says why, in plain words', () => {
    expect(notTradableReason(undefined)).toBe('Status not loaded yet');
    expect(notTradableReason(status('okx', { available: false }))).toBe('Not available in this version');
    expect(notTradableReason(status('okx', { connected: false, ordersEnabled: true }))).toBe('Not connected');
    expect(notTradableReason(status('okx', { connected: true, ordersEnabled: false }))).toBe('Orders are switched off on this server');
    expect(notTradableReason(status('okx', { connected: true, ordersEnabled: true }))).toBeNull();
  });
});

describe('pickExchange', () => {
  it('keeps the requested exchange when it can trade', () => {
    const s = all({ binance: { connected: true }, okx: { connected: true, ordersEnabled: true } });
    expect(pickExchange(s, 'okx')).toBe('okx');
  });

  it('keeps a requested exchange that cannot trade: its charts and prices need no key', () => {
    const s = all({ binance: { connected: true }, okx: { connected: false } });
    expect(pickExchange(s, 'okx')).toBe('okx');
  });

  it('starts on the first exchange that can trade when none is asked for, or the ask is not an exchange', () => {
    const s = all({ binance: { connected: false }, okx: { connected: true, ordersEnabled: true } });
    expect(pickExchange(s, null)).toBe('okx');
    expect(pickExchange(s, 'nonsense')).toBe('okx');
  });

  it('keeps a valid request, and defaults to binance, when nothing can trade yet', () => {
    expect(pickExchange(all(), 'kucoin')).toBe('kucoin');
    expect(pickExchange(all(), 'nonsense')).toBe('binance');
    expect(pickExchange(null, null)).toBe('binance');
  });
});

describe('pickerOptions', () => {
  it('lists all four in a fixed order and disables the ones that cannot trade, with the reason', () => {
    const opts = pickerOptions(all({ binance: { connected: true }, okx: { connected: true } }));
    expect(opts.map((o) => o.value)).toEqual(['binance', 'okx', 'kucoin', 'mexc']);
    expect(opts.map((o) => o.disabled)).toEqual([false, true, true, true]);
    expect(opts[1].reason).toBe('Orders are switched off on this server');
    expect(opts[2].reason).toBe('Not connected');
    expect(opts[0].label).toBe('Binance');
  });

  it('shows everything as disabled until the statuses load', () => {
    expect(pickerOptions(null).every((o) => o.disabled)).toBe(true);
  });
});

describe('guidanceFor', () => {
  it('asks for a passphrase on OKX and KuCoin only', () => {
    expect(guidanceFor('okx').needsPassphrase).toBe(true);
    expect(guidanceFor('kucoin').needsPassphrase).toBe(true);
    expect(guidanceFor('binance').needsPassphrase).toBe(false);
    expect(guidanceFor('mexc').needsPassphrase).toBe(false);
  });

  it('asks the owner to confirm a trade-only key where the exchange cannot be inspected', () => {
    expect(guidanceFor('mexc').tradeOnlyTick).toBe(true);
    expect(guidanceFor('binance').tradeOnlyTick).toBe(false);
    expect(guidanceFor('okx').tradeOnlyTick).toBe(false);
    expect(guidanceFor('kucoin').tradeOnlyTick).toBe(false);
  });

  it('tells the owner what to turn on and what to leave off, per exchange', () => {
    expect(guidanceFor('okx').advice).toMatch(/Trade/);
    expect(guidanceFor('okx').advice).toMatch(/Withdraw/);
    expect(guidanceFor('kucoin').advice).toMatch(/Transfer/);
    expect(guidanceFor('kucoin').advice).toMatch(/Spot HF/);
    expect(guidanceFor('mexc').advice).toMatch(/withdraw/i);
    expect(guidanceFor('binance').advice).toMatch(/Enable Withdrawals/);
  });
});

describe('connectBody and canSubmitConnection', () => {
  const f = { apiKey: ' k ', apiSecret: ' s ', passphrase: ' p ', tradeOnlyConfirmed: true };

  it('trims the key and secret, keeps the passphrase exactly, and sends the confirmation only where it applies', () => {
    expect(connectBody('okx', f)).toEqual({ apiKey: 'k', apiSecret: 's', passphrase: ' p ' });
    expect(connectBody('binance', f)).toEqual({ apiKey: 'k', apiSecret: 's' });
    expect(connectBody('mexc', f)).toEqual({ apiKey: 'k', apiSecret: 's', tradeOnlyConfirmed: true });
    expect(connectBody('mexc', { ...f, tradeOnlyConfirmed: false })).toEqual({ apiKey: 'k', apiSecret: 's' });
  });

  it('is ready only when every field the exchange needs is filled', () => {
    expect(canSubmitConnection('binance', { apiKey: 'k', apiSecret: 's', passphrase: '', tradeOnlyConfirmed: false }, null)).toBe(true);
    expect(canSubmitConnection('binance', { apiKey: '', apiSecret: 's', passphrase: '', tradeOnlyConfirmed: false }, null)).toBe(false);
    expect(canSubmitConnection('okx', { apiKey: 'k', apiSecret: 's', passphrase: '', tradeOnlyConfirmed: false }, null)).toBe(false);
    expect(canSubmitConnection('okx', { apiKey: 'k', apiSecret: 's', passphrase: 'p', tradeOnlyConfirmed: false }, null)).toBe(true);
    expect(canSubmitConnection('mexc', { apiKey: 'k', apiSecret: 's', passphrase: '', tradeOnlyConfirmed: false }, null)).toBe(false);
    expect(canSubmitConnection('mexc', { apiKey: 'k', apiSecret: 's', passphrase: '', tradeOnlyConfirmed: true }, null)).toBe(true);
  });

  it('is never ready while the server cannot store keys', () => {
    expect(canSubmitConnection('binance', { apiKey: 'k', apiSecret: 's', passphrase: '', tradeOnlyConfirmed: false }, 'database is down')).toBe(false);
  });
});
