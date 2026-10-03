import { CredentialsRepository } from './credentials.repository';

const stored = {
  exchange: 'binance',
  apiKeyEnc: Buffer.from('k'),
  apiSecretEnc: Buffer.from('s'),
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
          exchange: 'binance', api_key_enc: stored.apiKeyEnc, api_secret_enc: stored.apiSecretEnc, key_hint: 'ab12',
          master_key_id: 'deadbeef', permissions: stored.permissions, verified_at: stored.verifiedAt, updated_at: stored.verifiedAt,
        }],
      }),
    };
    const got = await new CredentialsRepository(db as never).get('binance');
    expect(got).toMatchObject({ exchange: 'binance', keyHint: 'ab12', masterKeyId: 'deadbeef', permissions: stored.permissions });
    expect(got?.apiKeyEnc).toEqual(stored.apiKeyEnc);
  });
  it('upserts by exchange', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    await new CredentialsRepository(db as never).put(stored);
    const [sql, params] = db.queryStrict.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_credentials/);
    expect(sql).toMatch(/ON CONFLICT \(exchange\) DO UPDATE/);
    expect(params[0]).toBe('binance');
    expect(params[1]).toEqual(stored.apiKeyEnc);
  });
  it('deletes by exchange', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    await new CredentialsRepository(db as never).delete('binance');
    expect(db.queryStrict.mock.calls[0][1]).toEqual(['binance']);
  });
});
