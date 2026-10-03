import { buildBalanceRows, DUST_USD } from './balances';

const bal = (asset: string, free: number, locked: number, valueUsd?: number | null) => ({
  asset,
  free,
  locked,
  total: free + locked,
  valueUsd,
});

describe('buildBalanceRows', () => {
  it('sorts valued assets by value descending, then unvalued assets by name', () => {
    const { rows } = buildBalanceRows(
      { A: bal('A', 1, 0, 5), B: bal('B', 1, 0, 500), Z: bal('Z', 3, 0, null), M: bal('M', 2, 0, null) },
      ['Z', 'M'],
    );
    expect(rows.map((r) => r.asset)).toEqual(['B', 'A', 'M', 'Z']);
  });

  it('never turns an unvalued asset into zero dollars', () => {
    const { rows } = buildBalanceRows({ X: bal('X', 10, 0, undefined) }, ['X']);
    expect(rows[0].valueUsd).toBeNull();
  });

  it('treats an asset listed as unvalued as unvalued even if a value is present', () => {
    const { rows } = buildBalanceRows({ X: bal('X', 10, 0, 123) }, ['X']);
    expect(rows[0].valueUsd).toBeNull();
  });

  it('moves valued dust below the threshold into a separate list', () => {
    const { rows, dust } = buildBalanceRows({
      BIG: bal('BIG', 1, 0, 100),
      TINY: bal('TINY', 0.001, 0, DUST_USD / 2),
      EDGE: bal('EDGE', 1, 0, DUST_USD),
    });
    expect(rows.map((r) => r.asset)).toEqual(['BIG', 'EDGE']);
    expect(dust.map((r) => r.asset)).toEqual(['TINY']);
  });

  it('never classes an unvalued asset as dust, because its worth is unknown', () => {
    const { rows, dust } = buildBalanceRows({ X: bal('X', 0.0001, 0, null) }, ['X']);
    expect(rows).toHaveLength(1);
    expect(dust).toHaveLength(0);
  });

  it('omits assets with a zero total', () => {
    const { rows, dust } = buildBalanceRows({ E: bal('E', 0, 0, 0), F: bal('F', 1, 0, 50) });
    expect(rows.map((r) => r.asset)).toEqual(['F']);
    expect(dust).toEqual([]);
  });

  it('returns nothing for no balances', () => {
    expect(buildBalanceRows({})).toEqual({ rows: [], dust: [] });
  });
});
