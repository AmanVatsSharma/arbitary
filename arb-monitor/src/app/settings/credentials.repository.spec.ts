import { CredentialsRepository } from './credentials.repository';

const stored = {
  exchange: 'binance',
  apiKeyEnc: Buffer.from('k'),
  apiSecretEnc: Buffer.from('s'),
  apiPassphraseEnc: Buffer.from('p'),
  keyHint: 'ab12',
  masterKeyId: 'deadbeef',
  permissions: { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true },
  verifiedAt: new Date('2026-10-03T10:00:00Z'),
};

describe('CredentialsRepository', () => {
  it('returns null when no row exists', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    expect(await new CredentialsRepository(db as never).get('binance')).toBeNull();
  });
  it('maps a row to a StoredCredential', async () => {
    const db = {
      queryStrict: jest.fn().mockResolvedValue({
        rows: [{
          exchange: 'binance', api_key_enc: stored.apiKeyEnc, api_secret_enc: stored.apiSecretEnc, api_passphrase_enc: stored.apiPassphraseEnc, key_hint: 'ab12',
          master_key_id: 'deadbeef', permissions: stored.permissions, verified_at: stored.verifiedAt, updated_at: stored.verifiedAt,
        }],
      }),
    };
    const got = await new CredentialsRepository(db as never).get('binance');
    expect(got).toMatchObject({ exchange: 'binance', keyHint: 'ab12', masterKeyId: 'deadbeef', permissions: stored.permissions });
    expect(got?.apiKeyEnc).toEqual(stored.apiKeyEnc);
    expect(got?.apiPassphraseEnc).toEqual(stored.apiPassphraseEnc);
  });
  it('upserts by exchange', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    await new CredentialsRepository(db as never).put(stored);
    const [sql, params] = db.queryStrict.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_credentials/);
    expect(sql).toMatch(/ON CONFLICT \(exchange\) DO UPDATE/);
    expect(params[0]).toBe('binance');
    expect(params[1]).toEqual(stored.apiKeyEnc);
    expect(sql).toMatch(/api_passphrase_enc/);
    expect(params[7]).toEqual(stored.apiPassphraseEnc);
  });
  it('maps a row without a passphrase to null (Binance keys have none)', async () => {
    const db = {
      queryStrict: jest.fn().mockResolvedValue({
        rows: [{
          exchange: 'binance', api_key_enc: stored.apiKeyEnc, api_secret_enc: stored.apiSecretEnc, api_passphrase_enc: null,
          key_hint: 'ab12', master_key_id: 'deadbeef', permissions: stored.permissions, verified_at: stored.verifiedAt,
        }],
      }),
    };
    expect((await new CredentialsRepository(db as never).get('binance'))?.apiPassphraseEnc).toBeNull();
  });
  it('stores a missing passphrase as NULL', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    const { apiPassphraseEnc: _omit, ...withoutPassphrase } = stored;
    await new CredentialsRepository(db as never).put(withoutPassphrase);
    expect(db.queryStrict.mock.calls[0][1][7]).toBeNull();
  });
  it('deletes by exchange', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    await new CredentialsRepository(db as never).delete('binance');
    expect(db.queryStrict.mock.calls[0][1]).toEqual(['binance']);
  });
});
