import { parseOpportunitiesQuery, parseShadowQuery } from './query';

describe('parseOpportunitiesQuery', () => {
  it('has sensible defaults: 50 rows, any net gap, flagged rows hidden', () => {
    expect(parseOpportunitiesQuery({})).toEqual({ ok: true, value: { limit: 50, minNetBps: -1000, includeFlagged: false } });
  });

  it('reads a limit, a minimum net gap (negative allowed) and the flagged switch', () => {
    expect(parseOpportunitiesQuery({ limit: '200', minNetBps: '-2.5', flagged: 'true' })).toEqual({
      ok: true,
      value: { limit: 200, minNetBps: -2.5, includeFlagged: true },
    });
    expect(parseOpportunitiesQuery({ flagged: 'false' })).toMatchObject({ ok: true, value: { includeFlagged: false } });
  });

  it('refuses a limit that is not a whole number from 1 to 500', () => {
    for (const limit of ['0', '501', '1.5', 'abc', '-3']) expect(parseOpportunitiesQuery({ limit })).toMatchObject({ ok: false });
  });

  it('refuses a minimum net gap that is not a number or is out of range', () => {
    for (const minNetBps of ['abc', '100000', '-100000', 'Infinity']) expect(parseOpportunitiesQuery({ minNetBps })).toMatchObject({ ok: false });
  });

  it('refuses a flagged value that is not true or false', () => {
    expect(parseOpportunitiesQuery({ flagged: 'maybe' })).toMatchObject({ ok: false });
  });
});

describe('parseShadowQuery', () => {
  it('defaults to 100 records and accepts 1 to 500', () => {
    expect(parseShadowQuery({})).toEqual({ ok: true, value: { limit: 100 } });
    expect(parseShadowQuery({ limit: '500' })).toEqual({ ok: true, value: { limit: 500 } });
    expect(parseShadowQuery({ limit: '0' })).toMatchObject({ ok: false });
    expect(parseShadowQuery({ limit: '501' })).toMatchObject({ ok: false });
  });
});
