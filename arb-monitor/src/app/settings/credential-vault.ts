import { Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** DI token for the (nullable) vault provided by SettingsCoreModule. */
export const CREDENTIAL_VAULT = 'CREDENTIAL_VAULT';

const IV_LEN = 12;
const TAG_LEN = 16;
/** Binds a ciphertext to its exchange. For Binance this is byte-for-byte the value used before exchanges existed. */
const aadFor = (exchange: string) => Buffer.from(`arb-credentials:${exchange}:v1`);

export class VaultError extends Error {
  constructor(
    readonly code: 'master_key_invalid' | 'ciphertext_invalid',
    message: string,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

/**
 * AES-256-GCM. Stored layout: iv(12) || authTag(16) || ciphertext.
 * The master key lives only in the server environment (ARB_MASTER_KEY, 32 random
 * bytes, base64) — never in the repo, the database, logs, or API responses.
 */
export class CredentialVault {
  private readonly key: Buffer;
  /** First 8 hex chars of SHA-256(master key); detects a changed master key. */
  readonly keyId: string;

  constructor(masterKeyBase64: string) {
    const key = Buffer.from(masterKeyBase64, 'base64');
    if (key.length !== 32) {
      throw new VaultError('master_key_invalid', 'ARB_MASTER_KEY must be 32 random bytes encoded as base64');
    }
    this.key = key;
    this.keyId = createHash('sha256').update(key).digest('hex').slice(0, 8);
  }

  /** Vault, or null when the variable is unset/blank. Throws if set but malformed. */
  static fromEnv(value: string | undefined): CredentialVault | null {
    if (!value || !value.trim()) return null;
    return new CredentialVault(value.trim());
  }

  encrypt(plain: string, exchange = 'binance'): Buffer {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(aadFor(exchange));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  decrypt(blob: Buffer, exchange = 'binance'): string {
    if (blob.length < IV_LEN + TAG_LEN + 1) {
      throw new VaultError('ciphertext_invalid', 'Stored credential is malformed');
    }
    const iv = blob.subarray(0, IV_LEN);
    const tag = blob.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const body = blob.subarray(IV_LEN + TAG_LEN);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAAD(aadFor(exchange));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      throw new VaultError(
        'ciphertext_invalid',
        'Stored credential failed authentication (tampered, or encrypted with a different master key)',
      );
    }
  }
}

/** Provider factory: never throws; a malformed/missing key disables key storage instead of crashing boot. */
export function createVaultFromEnv(env: string | undefined = process.env.ARB_MASTER_KEY): CredentialVault | null {
  try {
    return CredentialVault.fromEnv(env);
  } catch (err) {
    new Logger('CredentialVault').error(`${(err as Error).message} — storing exchange keys is disabled.`);
    return null;
  }
}
