import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type { KeyPermissions } from './exchange-key-validator';

export interface StoredCredential {
  exchange: string;
  apiKeyEnc: Buffer;
  apiSecretEnc: Buffer;
  /** OKX and KuCoin only; null for exchanges without one. */
  apiPassphraseEnc?: Buffer | null;
  keyHint: string;
  masterKeyId: string;
  permissions: KeyPermissions;
  verifiedAt: Date;
}

@Injectable()
export class CredentialsRepository {
  constructor(private readonly db: DatabaseService) {}

  async get(exchange: string): Promise<StoredCredential | null> {
    const res = await this.db.queryStrict(
      `SELECT exchange, api_key_enc, api_secret_enc, api_passphrase_enc, key_hint, master_key_id, permissions, verified_at
       FROM arb_credentials WHERE exchange = $1`,
      [exchange],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      exchange: row.exchange,
      apiKeyEnc: row.api_key_enc,
      apiSecretEnc: row.api_secret_enc,
      apiPassphraseEnc: row.api_passphrase_enc ?? null,
      keyHint: row.key_hint,
      masterKeyId: row.master_key_id,
      permissions: row.permissions,
      verifiedAt: new Date(row.verified_at),
    };
  }

  async put(c: StoredCredential): Promise<void> {
    await this.db.queryStrict(
      `INSERT INTO arb_credentials
         (exchange, api_key_enc, api_secret_enc, key_hint, master_key_id, permissions, verified_at, api_passphrase_enc)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (exchange) DO UPDATE SET
         api_key_enc = EXCLUDED.api_key_enc, api_secret_enc = EXCLUDED.api_secret_enc,
         api_passphrase_enc = EXCLUDED.api_passphrase_enc,
         key_hint = EXCLUDED.key_hint, master_key_id = EXCLUDED.master_key_id,
         permissions = EXCLUDED.permissions, verified_at = EXCLUDED.verified_at, updated_at = now()`,
      [c.exchange, c.apiKeyEnc, c.apiSecretEnc, c.keyHint, c.masterKeyId, JSON.stringify(c.permissions), c.verifiedAt, c.apiPassphraseEnc ?? null],
    );
  }

  async delete(exchange: string): Promise<void> {
    await this.db.queryStrict(`DELETE FROM arb_credentials WHERE exchange = $1`, [exchange]);
  }
}
