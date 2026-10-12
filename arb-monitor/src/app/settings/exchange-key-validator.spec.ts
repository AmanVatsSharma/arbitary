import { ExchangeKeyValidator, KeyValidationError } from './exchange-key-validator';

const KEY = 'K'.repeat(64);
const SECRET = 'S'.repeat(64);
const resp = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(body),
});

const restrictions = (over: Record<string, unknown> = {}) => ({
  ipRestrict: true, enableWithdrawals: false, enableSpotAndMarginTrading: true, ...over,
});

function validatorWith(...responses: Array<ReturnType<typeof resp> | Error>) {
  const fetchFn = jest.fn();
  for (const r of responses) {
    if (r instanceof Error) fetchFn.mockRejectedValueOnce(r);
    else fetchFn.mockResolvedValueOnce(r);
  }
  return { validator: new ExchangeKeyValidator(fetchFn as never, () => 1700000000000), fetchFn };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as KeyValidationError).code;
  }
  return 'none';
};

describe('ExchangeKeyValidator', () => {
  it('accepts a trading key that cannot withdraw and reports its permissions', async () => {
    const { validator } = validatorWith(resp({ canTrade: true }), resp(restrictions()));
    expect(await validator.validate(KEY, SECRET)).toEqual({
      spotTrading: true, withdrawalsEnabled: false, ipRestricted: true,
    });
  });

  it('reports ipRestricted=false so the caller can warn', async () => {
    const { validator } = validatorWith(resp({ canTrade: true }), resp(restrictions({ ipRestrict: false })));
    expect((await validator.validate(KEY, SECRET)).ipRestricted).toBe(false);
  });

  it('accepts a key that can withdraw funds and reports it, because the owner decides which key to use', async () => {
    const { validator } = validatorWith(resp({ canTrade: true }), resp(restrictions({ enableWithdrawals: true })));
    expect(await validator.validate(KEY, SECRET)).toEqual({ spotTrading: true, withdrawalsEnabled: true, ipRestricted: true });
  });

  it('accepts a key that cannot trade spot and reports it, so the page can warn', async () => {
    expect((await validatorWith(resp({ canTrade: false }), resp(restrictions())).validator.validate(KEY, SECRET)).spotTrading).toBe(false);
    expect(
      (await validatorWith(resp({ canTrade: true }), resp(restrictions({ enableSpotAndMarginTrading: false }))).validator.validate(KEY, SECRET)).spotTrading,
    ).toBe(false);
  });

  it("maps a Binance 400/401/403 to binance_rejected with Binance's message but never the credentials", async () => {
    const { validator } = validatorWith(resp({ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' }, 401));
    try {
      await validator.validate(KEY, SECRET);
      throw new Error('should have thrown');
    } catch (e) {
      const err = e as KeyValidationError;
      expect(err.code).toBe('binance_rejected');
      expect(err.message).toContain('Invalid API-key');
      expect(err.message).not.toContain(KEY);
      expect(err.message).not.toContain(SECRET);
    }
  });

  it.each([429, 418, 500, 503])('treats HTTP %i as binance_unreachable', async (status) => {
    expect(await codeOf(validatorWith(resp({}, status)).validator.validate(KEY, SECRET))).toBe('binance_unreachable');
  });

  it('treats a network failure as binance_unreachable', async () => {
    expect(await codeOf(validatorWith(new Error('ECONNRESET')).validator.validate(KEY, SECRET))).toBe('binance_unreachable');
  });

  it('sends signed GETs to mainnet with the key header and never the secret', async () => {
    const { validator, fetchFn } = validatorWith(resp({ canTrade: true }), resp(restrictions()));
    await validator.validate(KEY, SECRET);
    const [accountUrl, accountInit] = fetchFn.mock.calls[0];
    const [restrictionsUrl] = fetchFn.mock.calls[1];
    expect(accountUrl).toMatch(/^https:\/\/api\.binance\.com\/api\/v3\/account\?/);
    expect(restrictionsUrl).toMatch(/^https:\/\/api\.binance\.com\/sapi\/v1\/account\/apiRestrictions\?/);
    expect(new URL(accountUrl).searchParams.get('signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(new URL(accountUrl).searchParams.get('timestamp')).toBe('1700000000000');
    expect(accountInit.method).toBe('GET');
    expect(accountInit.headers['X-MBX-APIKEY']).toBe(KEY);
    expect(accountUrl).not.toContain(SECRET);
  });
});
