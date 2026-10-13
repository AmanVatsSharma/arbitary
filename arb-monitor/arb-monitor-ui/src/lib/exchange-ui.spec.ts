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
  status('bitget', { needsPassphrase: true, ...over.bitget }),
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
  it('lists all five in a fixed order and disables the ones that cannot trade, with the reason', () => {
    const opts = pickerOptions(all({ binance: { connected: true }, okx: { connected: true } }));
    expect(opts.map((o) => o.value)).toEqual(['binance', 'okx', 'kucoin', 'mexc', 'bitget']);
    expect(opts.map((o) => o.disabled)).toEqual([false, true, true, true, true]);
    expect(opts[4].label).toBe('Bitget');
    expect(opts[1].reason).toBe('Orders are switched off on this server');
    expect(opts[2].reason).toBe('Not connected');
    expect(opts[0].label).toBe('Binance');
  });

  it('shows everything as disabled until the statuses load', () => {
    expect(pickerOptions(null).every((o) => o.disabled)).toBe(true);
  });
});

describe('guidanceFor', () => {
  it('asks for a passphrase on OKX, KuCoin and Bitget only', () => {
    expect(guidanceFor('okx').needsPassphrase).toBe(true);
    expect(guidanceFor('kucoin').needsPassphrase).toBe(true);
    expect(guidanceFor('bitget').needsPassphrase).toBe(true);
    expect(guidanceFor('binance').needsPassphrase).toBe(false);
    expect(guidanceFor('mexc').needsPassphrase).toBe(false);
  });

  it('never asks for a trade-only confirmation: any key is accepted', () => {
    for (const e of ['binance', 'okx', 'kucoin', 'mexc', 'bitget'] as const) {
      expect(guidanceFor(e)).not.toHaveProperty('tradeOnlyTick');
      expect(guidanceFor(e).advice).not.toMatch(/rejected/i);
    }
  });

  it('tells the owner what to turn on per exchange, and that withdrawal permission is optional, never required to be off', () => {
    expect(guidanceFor('okx').advice).toMatch(/Trade/);
    expect(guidanceFor('kucoin').advice).toMatch(/Spot HF/);
    expect(guidanceFor('kucoin').advice).toMatch(/Spot/);
    expect(guidanceFor('mexc').advice).toMatch(/cannot show/i);
    expect(guidanceFor('binance').advice).toMatch(/Spot & Margin Trading/);
    for (const e of ['binance', 'okx', 'kucoin', 'mexc', 'bitget'] as const) expect(guidanceFor(e).advice).toMatch(/withdraw|Transfer/i);
    expect(guidanceFor('bitget').advice).toMatch(/Spot/);
    expect(guidanceFor('bitget').advice).toMatch(/classic/i);
    expect(guidanceFor('bitget').advice).toMatch(/passphrase/i);
  });
});

describe('connectBody and canSubmitConnection', () => {
  const f = { apiKey: ' k ', apiSecret: ' s ', passphrase: ' p ' };

  it('trims the key and secret and keeps the passphrase exactly; only OKX and KuCoin send one', () => {
    expect(connectBody('okx', f)).toEqual({ apiKey: 'k', apiSecret: 's', passphrase: ' p ' });
    expect(connectBody('kucoin', f)).toEqual({ apiKey: 'k', apiSecret: 's', passphrase: ' p ' });
    expect(connectBody('bitget', f)).toEqual({ apiKey: 'k', apiSecret: 's', passphrase: ' p ' });
    expect(connectBody('binance', f)).toEqual({ apiKey: 'k', apiSecret: 's' });
    expect(connectBody('mexc', f)).toEqual({ apiKey: 'k', apiSecret: 's' });
  });

  it('is ready as soon as the key, the secret and (where needed) the passphrase are filled: nothing else is required', () => {
    expect(canSubmitConnection('binance', { apiKey: 'k', apiSecret: 's', passphrase: '' }, null)).toBe(true);
    expect(canSubmitConnection('binance', { apiKey: '', apiSecret: 's', passphrase: '' }, null)).toBe(false);
    expect(canSubmitConnection('okx', { apiKey: 'k', apiSecret: 's', passphrase: '' }, null)).toBe(false);
    expect(canSubmitConnection('okx', { apiKey: 'k', apiSecret: 's', passphrase: 'p' }, null)).toBe(true);
    expect(canSubmitConnection('mexc', { apiKey: 'k', apiSecret: 's', passphrase: '' }, null)).toBe(true);
  });

  it('is never ready while the server cannot store keys', () => {
    expect(canSubmitConnection('binance', { apiKey: 'k', apiSecret: 's', passphrase: '' }, 'database is down')).toBe(false);
  });
});
