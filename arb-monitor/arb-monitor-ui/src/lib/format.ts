/* Display formatting helpers. Money uses fmtMoney (exact); nothing here abbreviates a dollar amount. */

export function fmtMs(ms: number) {
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(1)}s`;
  if (ms >= 1) return `${ms.toFixed(1)}ms`;
  return `${(ms * 1_000).toFixed(0)}µs`;
}

export function fmtPct(v: number, digits = 3) {
  const sign = v >= 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}%`;
}

export function fmtNum(v: number, maxFraction = 2): string {
  if (Math.abs(v) >= 1_000_000) return `${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `${(v / 1_000).toFixed(2)}k`;
  if (Number.isInteger(v)) return v.toLocaleString();
  return v.toLocaleString(undefined, { maximumFractionDigits: maxFraction });
}

export function fmtPrice(v: number, maxFraction = 2): string {
  if (Math.abs(v) >= 1) return v.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: maxFraction });
  if (Math.abs(v) >= 0.01) return v.toFixed(4);
  return v.toFixed(6);
}

export function agoLabel(ts: number): string {
  const diff = Date.now() - ts;
  if (diff < 0) return 'now';
  if (diff < 5_000) return `${(diff / 1000).toFixed(1)}s ago`;
  if (diff < 60_000) return `${Math.floor(diff / 1000)}s ago`;
  if (diff < 3_600_000) return `${Math.floor(diff / 60_000)}m ago`;
  return `${Math.floor(diff / 3_600_000)}h ago`;
}

/** Exact US-dollar amount ($1,000.00), for limits, balances and order sizes where abbreviation would mislead. */
export function fmtMoney(v: number): string {
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD' });
}

/** Exact whole-dollar amount ($143,891,987), for volumes where cents would only be noise. Never abbreviates. */
export function fmtMoneyWhole(v: number): string {
  return v.toLocaleString('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: 0 });
}

/** "2026-10-04 12:03 UTC", or '' for an unparseable value. */
export function fmtUtcDateTime(value: string | number | Date): string {
  const d = new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const iso = d.toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

/** Plain grouped decimal with no k/M abbreviation, for order sizes and prices. */
export function fmtDecimal(v: number, maxFraction = 8): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: maxFraction });
}

/** Milliseconds, or "-" when the value is missing, negative or not finite (never a made-up number). */
export function fmtMsOrDash(v: number | null | undefined): string {
  // A negative duration is not a measurement (the backend uses -1 for a failed probe).
  return typeof v === 'number' && Number.isFinite(v) && v >= 0 ? fmtMs(v) : '-';
}

/** Signed dollar amount with the sign in front of the dollar sign: +$17.37, -$109.83. */
export function fmtSignedMoney(v: number): string {
  const text = fmtMoney(Math.abs(v));
  if (text === '$0.00') return text; // rounds to zero: no sign
  return `${v < 0 ? '-' : '+'}${text}`;
}

/** Fixed number of decimals with grouping (120.42, 90.00), for columns that must line up. */
export function fmtFixed(v: number, digits = 2): string {
  return v.toLocaleString('en-US', { minimumFractionDigits: digits, maximumFractionDigits: digits });
}
