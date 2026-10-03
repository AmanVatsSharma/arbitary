import {
  BadGatewayException, BadRequestException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { CredentialVault } from './credential-vault';
import { CredentialsService } from './credentials.service';
import { KeyValidationError } from './exchange-key-validator';
import type { StoredCredential } from './credentials.repository';

const KEY = 'A'.repeat(64);
const SECRET = 'B'.repeat(64);
const PERMS = { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true };
const vault = () => new CredentialVault(randomBytes(32).toString('base64'));

function setup(opts: { vault?: CredentialVault | null; dbReady?: boolean; validate?: jest.Mock } = {}) {
  let row: StoredCredential | null = null;
  const repo = {
    get: jest.fn(async () => row),
    put: jest.fn(async (c: StoredCredential) => { row = c; }),
    delete: jest.fn(async () => { row = null; }),
  };
  const validator = { validate: opts.validate ?? jest.fn(async () => PERMS) };
  let configured = false;
  const strategy = {
    get isConfigured() { return configured; },
    configure: jest.fn(() => { configured = true; }),
    disconnect: jest.fn(() => { configured = false; }),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const db = { isReady: opts.dbReady ?? true };
  const v = opts.vault === undefined ? vault() : opts.vault;
  const svc = new CredentialsService(repo as never, validator as never, strategy as never, audit as never, db as never, v);
  return { svc, repo, validator, strategy, audit, vault: v, getRow: () => row };
}

describe('CredentialsService.connect', () => {
  it('validates, stores ciphertext (not plaintext), hot-swaps the strategy, and audits', async () => {
    const { svc, repo, strategy, audit, vault: v, getRow } = setup();
    const status = await svc.connect(KEY, SECRET, '203.0.113.9');
    expect(status.connected).toBe(true);
    expect(status.keyHint).toBe(KEY.slice(-4));
    expect(strategy.configure).toHaveBeenCalledWith(KEY, SECRET);
    const stored = getRow()!;
    expect(stored.apiKeyEnc.toString('latin1')).not.toContain(KEY);
    expect(v!.decrypt(stored.apiKeyEnc)).toBe(KEY);
    expect(v!.decrypt(stored.apiSecretEnc)).toBe(SECRET);
    expect(stored.masterKeyId).toBe(v!.keyId);
    expect(repo.put).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.exchange.connect', outcome: 'ok', ip: '203.0.113.9' }));
  });

  it('never returns or audits the key or secret', async () => {
    const { svc, audit } = setup();
    const status = await svc.connect(KEY, SECRET, null);
    expect(JSON.stringify(status)).not.toContain(KEY);
    expect(JSON.stringify(status)).not.toContain(SECRET);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(KEY);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(SECRET);
  });

  it('warns when the key is not IP-restricted', async () => {
    const { svc } = setup({ validate: jest.fn(async () => ({ ...PERMS, ipRestricted: false })) });
    expect((await svc.connect(KEY, SECRET, null)).warning).toMatch(/not restricted to specific IP/);
  });

  it.each([
    ['non-string key', 42, SECRET],
    ['short key', 'abc', SECRET],
    ['key with symbols', 'A'.repeat(63) + '!', SECRET],
    ['missing secret', KEY, undefined],
  ])('rejects malformed input (%s) before calling Binance', async (_l, k, s) => {
    const { svc, validator } = setup();
    await expect(svc.connect(k, s, null)).rejects.toBeInstanceOf(BadRequestException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 503 master_key_missing when the server has no encryption key', async () => {
    const { svc, validator } = setup({ vault: null });
    await expect(svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 503 database_unavailable when Postgres is down', async () => {
    const { svc, validator } = setup({ dbReady: false });
    await expect(svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 422 and stores nothing when the key can withdraw', async () => {
    const validate = jest.fn().mockRejectedValue(new KeyValidationError('withdrawals_enabled', 'can withdraw'));
    const { svc, repo, strategy, audit } = setup({ validate });
    await expect(svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(repo.put).not.toHaveBeenCalled();
    expect(strategy.configure).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rejected' }));
  });

  it('returns 502 when Binance is unreachable', async () => {
    const validate = jest.fn().mockRejectedValue(new KeyValidationError('binance_unreachable', 'down'));
    await expect(setup({ validate }).svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(BadGatewayException);
  });
});

describe('CredentialsService status / boot / disconnect', () => {
  it('reports not connected when nothing is stored', async () => {
    const status = await setup().svc.status();
    expect(status).toMatchObject({ connected: false, keyHint: null, ready: { database: true, masterKey: true } });
  });

  it('reports readiness flags without touching the DB when it is down', async () => {
    const { svc, repo } = setup({ dbReady: false, vault: null });
    expect(await svc.status()).toMatchObject({ connected: false, ready: { database: false, masterKey: false } });
    expect(repo.get).not.toHaveBeenCalled();
  });

  it('onModuleInit loads stored credentials into the strategy', async () => {
    const a = setup();
    await a.svc.connect(KEY, SECRET, null);
    // Fresh strategy, same repo + vault: simulates a process restart.
    const strategy = { isConfigured: false, configure: jest.fn(), disconnect: jest.fn() };
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, strategy as never, a.audit as never, { isReady: true } as never, a.vault);
    await svc2.onModuleInit();
    expect(strategy.configure).toHaveBeenCalledWith(KEY, SECRET);
  });

  it('onModuleInit refuses credentials encrypted with a different master key', async () => {
    const a = setup();
    await a.svc.connect(KEY, SECRET, null);
    const strategy = { isConfigured: false, configure: jest.fn(), disconnect: jest.fn() };
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, strategy as never, a.audit as never, { isReady: true } as never, vault());
    await svc2.onModuleInit();
    expect(strategy.configure).not.toHaveBeenCalled();
  });

  it('onModuleInit does nothing (and does not throw) without a vault or database', async () => {
    const { svc, repo } = setup({ vault: null });
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
    expect(repo.get).not.toHaveBeenCalled();
  });

  it('disconnect deletes the row, clears the strategy and audits', async () => {
    const { svc, repo, strategy, audit } = setup();
    await svc.connect(KEY, SECRET, null);
    const status = await svc.disconnect('203.0.113.9');
    expect(repo.delete).toHaveBeenCalledWith('binance');
    expect(strategy.disconnect).toHaveBeenCalled();
    expect(status.connected).toBe(false);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.exchange.disconnect' }));
  });
});
