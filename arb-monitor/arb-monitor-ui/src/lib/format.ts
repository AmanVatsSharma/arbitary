/* Re-usable format helpers — shared across trading components */

export function fmtMs(ms: number) {
  if (ms >= 1_000) return `${(ms / 1_000).toFixed(1)}s`;
  if (ms >= 1) return `${ms.toFixed(1)}ms`;
  return `${(ms * 1_000).toFixed(0)}µs`;
}

export function fmtPct(v: number, digits = 3) {
  const sign = v >= 0 ? '+' : '';
  return `${sign}${v.toFixed(digits)}%`;
}

export function fmtUSD(v: number, maxFraction = 2) {
  if (Math.abs(v) >= 1_000_000_000) return `$${(v / 1_000_000_000).toFixed(2)}B`;
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(2)}k`;
  return `$${v.toFixed(maxFraction)}`;
}

export function fmtUSDShort(v: number) {
  if (Math.abs(v) >= 1_000_000) return `$${(v / 1_000_000).toFixed(2)}M`;
  if (Math.abs(v) >= 1_000) return `$${(v / 1_000).toFixed(2)}k`;
  return `$${v.toFixed(2)}`;
}

export function fmtClock(date: Date) {
  return date.toLocaleTimeString('en-US', {
    hour12: false,
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });
}

export function fmtLatencyBar(pct: number) {
  const clamped = Math.max(0, Math.min(100, pct));
  return `linear-gradient(to right, var(--green) ${clamped}%, transparent ${clamped}%)`;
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
