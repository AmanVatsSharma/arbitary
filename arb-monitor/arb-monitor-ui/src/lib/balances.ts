export interface RawBalance {
  asset: string;
  free: number;
  locked: number;
  total: number;
  valueUsd?: number | null;
}

export interface BalanceRow {
  asset: string;
  free: number;
  locked: number;
  total: number;
  /** null means "no USDT market price", which is shown as such and never as $0. */
  valueUsd: number | null;
}

/** Valued balances worth less than this are collapsed behind "Show small balances". */
export const DUST_USD = 0.01;

/** Shown in place of a dollar value when an asset has no USDT market. */
export const UNVALUED_LABEL = 'No USDT market';

/**
 * Turns the server's balances into table rows: valued assets by value (largest first), then
 * unvalued assets by name. Unvalued assets are never treated as dust, because their worth is unknown.
 */
export function buildBalanceRows(
  balances: Record<string, RawBalance>,
  unvaluedAssets: readonly string[] = [],
): { rows: BalanceRow[]; dust: BalanceRow[] } {
  const unvalued = new Set(unvaluedAssets);
  const all: BalanceRow[] = Object.values(balances)
    .filter((b) => b.total > 0)
    .map((b) => ({
      asset: b.asset,
      free: b.free,
      locked: b.locked,
      total: b.total,
      valueUsd: unvalued.has(b.asset) || b.valueUsd === null || b.valueUsd === undefined ? null : b.valueUsd,
    }));

  const byOrder = (a: BalanceRow, b: BalanceRow) => {
    if (a.valueUsd !== null && b.valueUsd !== null) return b.valueUsd - a.valueUsd || a.asset.localeCompare(b.asset);
    if (a.valueUsd !== null) return -1;
    if (b.valueUsd !== null) return 1;
    return a.asset.localeCompare(b.asset);
  };
  all.sort(byOrder);

  const isDust = (r: BalanceRow) => r.valueUsd !== null && r.valueUsd < DUST_USD;
  return { rows: all.filter((r) => !isDust(r)), dust: all.filter(isDust) };
}
