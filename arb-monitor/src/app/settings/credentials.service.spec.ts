import {
  BadGatewayException, BadRequestException, NotImplementedException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { VenueRegistry } from '../execution/venues/venue-registry';
import { KeyCheckError } from '../execution/venues/venue';
import { CredentialVault } from './credential-vault';
import { CredentialsService } from './credentials.service';
import { KeyValidationError } from './exchange-key-validator';
import type { StoredCredential } from './credentials.repository';

const KEY = 'A'.repeat(64);
const SECRET = 'B'.repeat(64);
const MEXC_KEY = 'mx0vglAbCdEfGh1234';
const MEXC_SECRET = 'a1b2c3d4'.repeat(4);
const KC_KEY = 'a1b2c3d4'.repeat(3);
const KC_SECRET = '3f2b7c1e-9a4d-4e6b-8c11-0d5e7f9a2b3c';
const PERMS = { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true };
const UNKNOWN_PERMS = { spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: true, ipRestricted: false };
const vault = () => new CredentialVault(randomBytes(32).toString('base64'));

function venueDouble(id: string, label: string, extra: Record<string, unknown> = {}) {
  let configured = false;
  return {
    id,
    label,
    get isConfigured() { return configured; },
    configureCredentials: jest.fn(() => { configured = true; }),
    clearCredentials: jest.fn(() => { configured = false; }),
    ...extra,
  };
}

function setup(opts: {
  vault?: CredentialVault | null;
  dbReady?: boolean;
  validate?: jest.Mock;
  mexcValidate?: jest.Mock;
  kucoinValidate?: jest.Mock;
  bitgetValidate?: jest.Mock;
  enabled?: Array<'binance' | 'okx' | 'kucoin' | 'mexc' | 'bitget'>;
} = {}) {
  const rows = new Map<string, StoredCredential>();
  const repo = {
    get: jest.fn(async (ex: string) => rows.get(ex) ?? null),
    put: jest.fn(async (c: StoredCredential) => { rows.set(c.exchange, c); }),
    delete: jest.fn(async (ex: string) => { rows.delete(ex); }),
  };
  const validator = { validate: opts.validate ?? jest.fn(async () => PERMS) };
  const binance = venueDouble('binance', 'Binance');
  const mexc = venueDouble('mexc', 'MEXC', { validateKey: opts.mexcValidate ?? jest.fn(async () => UNKNOWN_PERMS) });
  const kucoin = venueDouble('kucoin', 'KuCoin', { validateKey: opts.kucoinValidate ?? jest.fn(async () => UNKNOWN_PERMS) });
  const bitget = venueDouble('bitget', 'Bitget', { validateKey: opts.bitgetValidate ?? jest.fn(async () => UNKNOWN_PERMS) });
  const registry = new VenueRegistry([binance as never, mexc as never, kucoin as never, bitget as never], opts.enabled ?? ['binance']);
  const audit = { record: jest.fn(async () => undefined) };
  const db = { isReady: opts.dbReady ?? true };
  const v = opts.vault === undefined ? vault() : opts.vault;
  const svc = new CredentialsService(repo as never, validator as never, registry as never, audit as never, db as never, v);
  return { svc, repo, validator, binance, mexc, kucoin, bitget, registry, audit, vault: v, rows };
}

describe('CredentialsService.connect (binance)', () => {
  it('validates, stores ciphertext (not plaintext), hot-swaps the venue, and audits', async () => {
    const { svc, repo, binance, audit, vault: v, rows } = setup();
    const status = await svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, '203.0.113.9');
    expect(status.connected).toBe(true);
    expect(status.exchange).toBe('binance');
    expect(status.keyHint).toBe(KEY.slice(-4));
    expect(binance.configureCredentials).toHaveBeenCalledWith({ apiKey: KEY, apiSecret: SECRET, passphrase: undefined });
    const stored = rows.get('binance')!;
    expect(stored.apiKeyEnc.toString('latin1')).not.toContain(KEY);
    expect(v!.decrypt(stored.apiKeyEnc, 'binance')).toBe(KEY);
    expect(v!.decrypt(stored.apiSecretEnc, 'binance')).toBe(SECRET);
    expect(stored.apiPassphraseEnc).toBeNull();
    expect(stored.masterKeyId).toBe(v!.keyId);
    expect(repo.put).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.exchange.connect', outcome: 'ok', ip: '203.0.113.9' }));
  });

  it('never returns or audits the key or secret', async () => {
    const { svc, audit } = setup();
    const status = await svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    expect(JSON.stringify(status)).not.toContain(KEY);
    expect(JSON.stringify(status)).not.toContain(SECRET);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(KEY);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(SECRET);
  });

  it('warns when the key is not IP-restricted', async () => {
    const { svc } = setup({ validate: jest.fn(async () => ({ ...PERMS, ipRestricted: false })) });
    expect((await svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null)).warning).toMatch(/not restricted to specific IP/);
  });

  it.each([
    ['non-string key', 42, SECRET],
    ['short key', 'abc', SECRET],
    ['key with symbols', 'A'.repeat(63) + '!', SECRET],
    ['missing secret', KEY, undefined],
  ])('rejects malformed input (%s) before calling the exchange', async (_l, k, s) => {
    const { svc, validator } = setup();
    await expect(svc.connect('binance', { apiKey: k, apiSecret: s }, null)).rejects.toBeInstanceOf(BadRequestException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 503 master_key_missing when the server has no encryption key', async () => {
    const { svc, validator } = setup({ vault: null });
    await expect(svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 503 database_unavailable when Postgres is down', async () => {
    const { svc, validator } = setup({ dbReady: false });
    await expect(svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('stores a key that can withdraw funds and warns about it: the owner decides which key to use', async () => {
    const validate = jest.fn(async () => ({ spotTrading: true, withdrawalsEnabled: true, ipRestricted: true }));
    const { svc, repo, binance, audit } = setup({ validate });
    const status = await svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    expect(status.connected).toBe(true);
    expect(repo.put).toHaveBeenCalledTimes(1);
    expect(binance.configureCredentials).toHaveBeenCalled();
    expect(status.warning).toMatch(/can withdraw/i);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'ok', detail: expect.objectContaining({ withdrawalsEnabled: true }) }));
  });

  it('stores a key that cannot trade spot and warns that orders will be refused by the exchange', async () => {
    const validate = jest.fn(async () => ({ spotTrading: false, withdrawalsEnabled: false, ipRestricted: true }));
    const { svc, repo } = setup({ validate });
    const status = await svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    expect(status.connected).toBe(true);
    expect(repo.put).toHaveBeenCalledTimes(1);
    expect(status.warning).toMatch(/cannot place spot orders/i);
  });

  it('returns 502 when Binance is unreachable', async () => {
    const validate = jest.fn().mockRejectedValue(new KeyValidationError('binance_unreachable', 'down'));
    await expect(setup({ validate }).svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null)).rejects.toBeInstanceOf(BadGatewayException);
  });
});

describe('CredentialsService.connect (other exchanges)', () => {
  it('stores a MEXC key bound to MEXC and validates through the venue; it needs no confirmation, the page is only told its permissions cannot be seen', async () => {
    const { svc, mexc, rows, vault: v } = setup();
    const status = await svc.connect('mexc', { apiKey: MEXC_KEY, apiSecret: MEXC_SECRET }, '203.0.113.9');
    expect(status).toMatchObject({ exchange: 'mexc', connected: true, ordersEnabled: false });
    expect(mexc.configureCredentials).toHaveBeenCalledWith({ apiKey: MEXC_KEY, apiSecret: MEXC_SECRET, passphrase: undefined });
    const stored = rows.get('mexc')!;
    expect(v!.decrypt(stored.apiKeyEnc, 'mexc')).toBe(MEXC_KEY);
    expect(() => v!.decrypt(stored.apiKeyEnc, 'binance')).toThrow();
    expect(stored.permissions).toMatchObject({ withdrawalsUnknown: true });
    expect(status.warning).toMatch(/IP/);
    expect(status.warning).toMatch(/does not show whether this key can withdraw/);
  });

  it('passes the passphrase to the venue and stores it encrypted for that exchange', async () => {
    const { svc, kucoin, rows, vault: v } = setup();
    await svc.connect('kucoin', { apiKey: KC_KEY, apiSecret: KC_SECRET, passphrase: 'my pass phrase', tradeOnlyConfirmed: true }, null);
    expect(kucoin.configureCredentials).toHaveBeenCalledWith({ apiKey: KC_KEY, apiSecret: KC_SECRET, passphrase: 'my pass phrase' });
    const stored = rows.get('kucoin')!;
    expect(stored.apiPassphraseEnc).not.toBeNull();
    expect(v!.decrypt(stored.apiPassphraseEnc as Buffer, 'kucoin')).toBe('my pass phrase');
    expect(stored.apiPassphraseEnc!.toString('latin1')).not.toContain('my pass phrase');
  });

  it('connects a Bitget key: validated through the venue, the passphrase stored encrypted for Bitget, any key accepted with a warning', async () => {
    const { svc, bitget, rows, vault: v } = setup();
    const key = 'bg_' + 'a1b2'.repeat(8);
    const secret = 'c3d4'.repeat(16);
    const status = await svc.connect('bitget', { apiKey: key, apiSecret: secret, passphrase: 'Bg Pass 1' }, '203.0.113.9');
    expect(status).toMatchObject({ exchange: 'bitget', connected: true, ordersEnabled: false });
    expect(bitget.configureCredentials).toHaveBeenCalledWith({ apiKey: key, apiSecret: secret, passphrase: 'Bg Pass 1' });
    const stored = rows.get('bitget')!;
    expect(v!.decrypt(stored.apiKeyEnc, 'bitget')).toBe(key);
    expect(v!.decrypt(stored.apiPassphraseEnc as Buffer, 'bitget')).toBe('Bg Pass 1');
    expect(() => v!.decrypt(stored.apiKeyEnc, 'okx')).toThrow();
    expect(stored.permissions).toMatchObject({ withdrawalsUnknown: true });
    expect(status.warning).toMatch(/does not show whether this key can withdraw/);
    await expect(svc.connect('bitget', { apiKey: key, apiSecret: secret }, null)).rejects.toBeInstanceOf(BadRequestException);
  });

  it('refuses a KuCoin key without a passphrase before calling the exchange', async () => {
    const { svc, kucoin } = setup();
    await expect(svc.connect('kucoin', { apiKey: KC_KEY, apiSecret: KC_SECRET, tradeOnlyConfirmed: true }, null)).rejects.toBeInstanceOf(BadRequestException);
    expect((kucoin as any).validateKey).not.toHaveBeenCalled();
  });

  it('does not mention unreadable permissions when the exchange showed the key cannot withdraw', async () => {
    const { svc } = setup({ mexcValidate: jest.fn(async () => ({ ...UNKNOWN_PERMS, withdrawalsUnknown: false })) });
    const status = await svc.connect('mexc', { apiKey: MEXC_KEY, apiSecret: MEXC_SECRET }, null);
    expect(status.connected).toBe(true);
    expect(status.warning ?? '').not.toMatch(/does not show whether/);
  });

  it('maps venue key-check failures to 422 and 502 and stores nothing', async () => {
    const rejected = setup({ mexcValidate: jest.fn().mockRejectedValue(new KeyCheckError('key_rejected', 'MEXC rejected the key')) });
    await expect(rejected.svc.connect('mexc', { apiKey: MEXC_KEY, apiSecret: MEXC_SECRET }, null)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(rejected.repo.put).not.toHaveBeenCalled();
    const down = setup({ mexcValidate: jest.fn().mockRejectedValue(new KeyCheckError('exchange_unreachable', 'down')) });
    await expect(down.svc.connect('mexc', { apiKey: MEXC_KEY, apiSecret: MEXC_SECRET, tradeOnlyConfirmed: true }, null)).rejects.toBeInstanceOf(BadGatewayException);
  });

  it('shows the exchange notes (for example an unopened account type) as part of the connection warning', async () => {
    const { svc } = setup({
      kucoinValidate: jest.fn(async () => ({ spotTrading: true, withdrawalsEnabled: false, withdrawalsUnknown: false, ipRestricted: true, notes: ['Your KuCoin Spot HF account is not opened.'] })),
    });
    const status = await svc.connect('kucoin', { apiKey: KC_KEY, apiSecret: KC_SECRET, passphrase: 'pp' }, null);
    expect(status.connected).toBe(true);
    expect(status.warning).toBe('Your KuCoin Spot HF account is not opened.');
  });

  it('says so (501) for an exchange that has no adapter yet', async () => {
    const { svc } = setup();
    await expect(svc.connect('okx', { apiKey: '3f2b7c1e-9a4d-4e6b-8c11-0d5e7f9a2b3c', apiSecret: 'a1b2c3d4'.repeat(4), passphrase: 'p' }, null)).rejects.toBeInstanceOf(NotImplementedException);
  });

  it('keeps each exchange separate: connecting MEXC does not touch Binance', async () => {
    const { svc, binance } = setup();
    await svc.connect('mexc', { apiKey: MEXC_KEY, apiSecret: MEXC_SECRET, tradeOnlyConfirmed: true }, null);
    expect(binance.configureCredentials).not.toHaveBeenCalled();
    expect((await svc.status('binance')).connected).toBe(false);
  });
});

describe('CredentialsService status / boot / disconnect', () => {
  it('reports not connected when nothing is stored, with what the exchange needs', async () => {
    const status = await setup().svc.status('binance');
    expect(status).toMatchObject({ exchange: 'binance', connected: false, keyHint: null, ordersEnabled: true, available: true, needsPassphrase: false, ready: { database: true, masterKey: true } });
    expect(await setup().svc.status('kucoin')).toMatchObject({ needsPassphrase: true, available: true, ordersEnabled: false });
    expect(await setup().svc.status('okx')).toMatchObject({ available: false });
  });

  it('lists all five exchanges, Bitget last, and says Bitget needs a passphrase', async () => {
    const all = await setup().svc.statusAll();
    expect(all.map((s) => s.exchange)).toEqual(['binance', 'okx', 'kucoin', 'mexc', 'bitget']);
    expect(all.find((s) => s.exchange === 'bitget')).toMatchObject({ label: 'Bitget', available: true, needsPassphrase: true });
  });

  it('reports readiness flags without touching the DB when it is down', async () => {
    const { svc, repo } = setup({ dbReady: false, vault: null });
    expect(await svc.status('binance')).toMatchObject({ connected: false, ready: { database: false, masterKey: false } });
    expect(repo.get).not.toHaveBeenCalled();
  });

  it('onModuleInit loads every stored exchange into its venue, including the passphrase', async () => {
    const a = setup();
    await a.svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    await a.svc.connect('kucoin', { apiKey: KC_KEY, apiSecret: KC_SECRET, passphrase: 'pp', tradeOnlyConfirmed: true }, null);
    // Fresh venues, same repo and vault: simulates a process restart.
    const binance = venueDouble('binance', 'Binance');
    const kucoin = venueDouble('kucoin', 'KuCoin');
    const registry = new VenueRegistry([binance as never, kucoin as never], ['binance']);
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, registry as never, a.audit as never, { isReady: true } as never, a.vault);
    await svc2.onModuleInit();
    expect(binance.configureCredentials).toHaveBeenCalledWith({ apiKey: KEY, apiSecret: SECRET, passphrase: undefined });
    expect(kucoin.configureCredentials).toHaveBeenCalledWith({ apiKey: KC_KEY, apiSecret: KC_SECRET, passphrase: 'pp' });
  });

  it('onModuleInit refuses credentials encrypted with a different master key', async () => {
    const a = setup();
    await a.svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    const binance = venueDouble('binance', 'Binance');
    const registry = new VenueRegistry([binance as never], ['binance']);
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, registry as never, a.audit as never, { isReady: true } as never, vault());
    await svc2.onModuleInit();
    expect(binance.configureCredentials).not.toHaveBeenCalled();
  });

  it('onModuleInit does nothing (and does not throw) without a vault or database', async () => {
    const { svc, repo } = setup({ vault: null });
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
    expect(repo.get).not.toHaveBeenCalled();
  });

  it('one exchange that fails to load does not stop the others', async () => {
    const a = setup();
    await a.svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    await a.svc.connect('mexc', { apiKey: MEXC_KEY, apiSecret: MEXC_SECRET, tradeOnlyConfirmed: true }, null);
    a.rows.get('mexc')!.apiKeyEnc = Buffer.from('corrupted-bytes-corrupted-bytes-corrupted');
    const binance = venueDouble('binance', 'Binance');
    const mexc = venueDouble('mexc', 'MEXC');
    const registry = new VenueRegistry([binance as never, mexc as never], ['binance']);
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, registry as never, a.audit as never, { isReady: true } as never, a.vault);
    await svc2.onModuleInit();
    expect(binance.configureCredentials).toHaveBeenCalled();
    expect(mexc.configureCredentials).not.toHaveBeenCalled();
  });

  it('disconnect deletes the row, clears the venue and audits', async () => {
    const { svc, repo, binance, audit } = setup();
    await svc.connect('binance', { apiKey: KEY, apiSecret: SECRET }, null);
    const status = await svc.disconnect('binance', '203.0.113.9');
    expect(repo.delete).toHaveBeenCalledWith('binance');
    expect(binance.clearCredentials).toHaveBeenCalled();
    expect(status.connected).toBe(false);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.exchange.disconnect' }));
  });
});
