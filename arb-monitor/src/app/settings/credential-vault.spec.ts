import { randomBytes } from 'node:crypto';
import { CredentialVault, VaultError, createVaultFromEnv } from './credential-vault';

const newKey = () => randomBytes(32).toString('base64');

describe('CredentialVault', () => {
  it('round-trips a value', () => {
    const vault = new CredentialVault(newKey());
    expect(vault.decrypt(vault.encrypt('s3cret-value'))).toBe('s3cret-value');
  });

  it('uses a fresh IV, so equal plaintexts encrypt differently', () => {
    const vault = new CredentialVault(newKey());
    expect(vault.encrypt('same').equals(vault.encrypt('same'))).toBe(false);
  });

  it('does not contain the plaintext in the stored bytes', () => {
    const vault = new CredentialVault(newKey());
    const blob = vault.encrypt('PLAINTEXT-MARKER');
    expect(blob.toString('latin1')).not.toContain('PLAINTEXT-MARKER');
  });

  it('detects tampering in the IV, the tag and the body', () => {
    const vault = new CredentialVault(newKey());
    const blob = vault.encrypt('x'); // 12 IV + 16 tag + 1 body = 29 bytes
    for (const index of [0, 12, 28]) {
      const bad = Buffer.from(blob);
      bad[index] ^= 0xff;
      expect(() => vault.decrypt(bad)).toThrow(VaultError);
    }
  });

  it('cannot decrypt with a different master key', () => {
    const blob = new CredentialVault(newKey()).encrypt('x');
    expect(() => new CredentialVault(newKey()).decrypt(blob)).toThrow(VaultError);
  });

  it('rejects truncated ciphertext', () => {
    expect(() => new CredentialVault(newKey()).decrypt(Buffer.alloc(10))).toThrow(VaultError);
  });

  it('exposes a stable 8-hex key id that differs between keys', () => {
    const a = newKey();
    expect(new CredentialVault(a).keyId).toMatch(/^[0-9a-f]{8}$/);
    expect(new CredentialVault(a).keyId).toBe(new CredentialVault(a).keyId);
    expect(new CredentialVault(a).keyId).not.toBe(new CredentialVault(newKey()).keyId);
  });

  it('rejects a master key that is not 32 bytes', () => {
    expect(() => new CredentialVault(randomBytes(16).toString('base64'))).toThrow(/32 random bytes/);
  });

  it('fromEnv returns null when unset or blank, a vault when valid, and throws when malformed', () => {
    expect(CredentialVault.fromEnv(undefined)).toBeNull();
    expect(CredentialVault.fromEnv('   ')).toBeNull();
    expect(CredentialVault.fromEnv(newKey())).toBeInstanceOf(CredentialVault);
    expect(() => CredentialVault.fromEnv('not-a-valid-key')).toThrow(VaultError);
  });

  it('createVaultFromEnv never throws: malformed becomes null (storing keys disabled)', () => {
    expect(createVaultFromEnv('not-a-valid-key')).toBeNull();
    expect(createVaultFromEnv(undefined)).toBeNull();
    expect(createVaultFromEnv(newKey())).toBeInstanceOf(CredentialVault);
  });
});
