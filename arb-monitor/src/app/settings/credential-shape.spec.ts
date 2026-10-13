import { CREDENTIAL_SHAPE, checkShape } from './credential-shape';

const A = (n: number) => 'A'.repeat(n);
const HEX = (n: number) => 'a1b2'.repeat(Math.ceil(n / 4)).slice(0, n);
const UUID = '3f2b7c1e-9a4d-4e6b-8c11-0d5e7f9a2b3c';

describe('credential shapes', () => {
  it('knows which exchanges need a passphrase', () => {
    expect(CREDENTIAL_SHAPE.binance.needsPassphrase).toBe(false);
    expect(CREDENTIAL_SHAPE.mexc.needsPassphrase).toBe(false);
    expect(CREDENTIAL_SHAPE.okx.needsPassphrase).toBe(true);
    expect(CREDENTIAL_SHAPE.kucoin.needsPassphrase).toBe(true);
    expect(CREDENTIAL_SHAPE.bitget.needsPassphrase).toBe(true);
  });
});

describe('checkShape', () => {
  it('accepts a Binance key and secret exactly as before (32 to 128 letters and digits) and trims them', () => {
    const r = checkShape('binance', { apiKey: ` ${A(64)} `, apiSecret: A(64) });
    expect(r).toEqual({ ok: true, apiKey: A(64), apiSecret: A(64), passphrase: undefined });
    expect(checkShape('binance', { apiKey: A(31), apiSecret: A(64) }).ok).toBe(false);
    expect(checkShape('binance', { apiKey: A(63) + '!', apiSecret: A(64) }).ok).toBe(false);
  });

  it('keeps the Binance wording of the error', () => {
    const r = checkShape('binance', { apiKey: 'abc', apiSecret: A(64) });
    expect(r).toMatchObject({ ok: false });
    expect((r as { message: string }).message).toBe('The API key and secret must each be 32–128 letters and digits, exactly as Binance shows them.');
  });

  it('accepts MEXC-style keys and rejects odd characters', () => {
    expect(checkShape('mexc', { apiKey: 'mx0vglAbCdEfGh1234', apiSecret: HEX(32) }).ok).toBe(true);
    expect(checkShape('mexc', { apiKey: 'mx0 vgl', apiSecret: HEX(32) }).ok).toBe(false);
    expect(checkShape('mexc', { apiKey: 'short', apiSecret: HEX(32) }).ok).toBe(false);
  });

  it('accepts a KuCoin key, a UUID secret and a passphrase, and requires the passphrase', () => {
    const good = checkShape('kucoin', { apiKey: HEX(24), apiSecret: UUID, passphrase: 'my pass phrase' });
    expect(good).toEqual({ ok: true, apiKey: HEX(24), apiSecret: UUID, passphrase: 'my pass phrase' });
    const missing = checkShape('kucoin', { apiKey: HEX(24), apiSecret: UUID });
    expect(missing).toMatchObject({ ok: false });
    expect((missing as { message: string }).message).toMatch(/passphrase/i);
  });

  it('accepts a Bitget key (bg_ and hex), a 64-character hex secret and a passphrase, and requires the passphrase', () => {
    const key = 'bg_' + HEX(32);
    expect(checkShape('bitget', { apiKey: key, apiSecret: HEX(64), passphrase: 'My Passphrase 1' })).toEqual({
      ok: true, apiKey: key, apiSecret: HEX(64), passphrase: 'My Passphrase 1',
    });
    const missing = checkShape('bitget', { apiKey: key, apiSecret: HEX(64) });
    expect(missing).toMatchObject({ ok: false });
    expect((missing as { message: string }).message).toMatch(/passphrase/i);
    expect(checkShape('bitget', { apiKey: 'bg key!', apiSecret: HEX(64), passphrase: 'p' }).ok).toBe(false);
    expect(checkShape('bitget', { apiKey: key, apiSecret: 'short', passphrase: 'p' }).ok).toBe(false);
  });

  it('accepts an OKX key (a UUID), a hex secret and a passphrase', () => {
    expect(checkShape('okx', { apiKey: UUID, apiSecret: HEX(32).toUpperCase(), passphrase: 'pw-123' }).ok).toBe(true);
  });

  it('keeps a passphrase exactly as given (it is used literally) but refuses empty, control characters and over-long ones', () => {
    expect(checkShape('okx', { apiKey: UUID, apiSecret: HEX(32), passphrase: '  spaced  ' })).toMatchObject({ ok: true, passphrase: '  spaced  ' });
    expect(checkShape('okx', { apiKey: UUID, apiSecret: HEX(32), passphrase: '' }).ok).toBe(false);
    expect(checkShape('okx', { apiKey: UUID, apiSecret: HEX(32), passphrase: 'a\nb' }).ok).toBe(false);
    expect(checkShape('okx', { apiKey: UUID, apiSecret: HEX(32), passphrase: 'x'.repeat(129) }).ok).toBe(false);
    expect(checkShape('okx', { apiKey: UUID, apiSecret: HEX(32), passphrase: 7 }).ok).toBe(false);
  });

  it('ignores a passphrase for exchanges that have none', () => {
    expect(checkShape('binance', { apiKey: A(64), apiSecret: A(64), passphrase: 'ignored' })).toMatchObject({ ok: true, passphrase: undefined });
  });

  it('rejects non-strings and missing values', () => {
    expect(checkShape('mexc', { apiKey: 42, apiSecret: HEX(32) }).ok).toBe(false);
    expect(checkShape('mexc', { apiKey: 'mx0vglAbCdEfGh1234', apiSecret: undefined }).ok).toBe(false);
  });
});
