import type { ExchangeType, ScanOpportunity, ShadowRecord, ShadowSummary } from '@arb-monitor/shared-types';

export interface ShadowOptions {
  /** A clean opportunity at or above this net gap (bps) becomes a record. */
  openAtNetBps: number;
  /** An open record closes once its net gap falls below this (lower than the open level: hysteresis). */
  closeBelowNetBps: number;
}

const keyOf = (o: Pick<ScanOpportunity, 'symbol' | 'buyExchange' | 'sellExchange'>): string => `${o.symbol}|${o.buyExchange}|${o.sellExchange}`;

/**
 * Follows the scanner's opportunities over time and turns each gap that opens into a record with a lifetime. It
 * records what was SEEN in the scans (so its time resolution is the scan interval); it trades nothing. Pure state
 * machine: the caller supplies the clock and the ids.
 */
export class ShadowTracker {
  private readonly records = new Map<string, ShadowRecord>();

  constructor(
    private readonly opts: ShadowOptions,
    private readonly newId: () => string,
  ) {}

  open(): ShadowRecord[] {
    return [...this.records.values()];
  }

  update(
    opps: readonly ScanOpportunity[],
    now: number,
    rtt: (exchange: ExchangeType) => number | null,
  ): { opened: ShadowRecord[]; closed: ShadowRecord[] } {
    const opened: ShadowRecord[] = [];
    const closed: ShadowRecord[] = [];
    const clean = new Map<string, ScanOpportunity>();
    for (const o of opps) if (o.flags.length === 0) clean.set(keyOf(o), o);

    for (const [key, rec] of this.records) {
      const o = clean.get(key);
      if (o && o.netBps >= this.opts.closeBelowNetBps) {
        rec.lastSeenAt = now;
        rec.lifetimeMs = now - rec.openedAt;
        rec.scans += 1;
        rec.peakNetBps = Math.max(rec.peakNetBps, o.netBps);
        if (rec.sizedQty === null && o.sizing) {
          rec.sizedQty = o.sizing.qty;
          rec.sizedNotionalUsd = o.sizing.notionalUsd;
          rec.expectedProfitUsd = o.sizing.netProfitUsd;
        }
      } else {
        rec.closedAt = now;
        closed.push(rec);
        this.records.delete(key);
      }
    }

    for (const [key, o] of clean) {
      if (this.records.has(key) || o.netBps < this.opts.openAtNetBps) continue;
      const rec: ShadowRecord = {
        id: this.newId(),
        symbol: o.symbol,
        buyExchange: o.buyExchange,
        sellExchange: o.sellExchange,
        openedAt: now,
        lastSeenAt: now,
        closedAt: null,
        lifetimeMs: 0,
        scans: 1,
        netBpsAtOpen: o.netBps,
        peakNetBps: o.netBps,
        buyAskAtOpen: o.buyAsk,
        sellBidAtOpen: o.sellBid,
        sizedQty: o.sizing?.qty ?? null,
        sizedNotionalUsd: o.sizing?.notionalUsd ?? null,
        expectedProfitUsd: o.sizing?.netProfitUsd ?? null,
        buyRttMs: rtt(o.buyExchange),
        sellRttMs: rtt(o.sellExchange),
      };
      this.records.set(key, rec);
      opened.push(rec);
    }
    return { opened, closed };
  }
}

const median = (v: number[]): number | null => {
  if (v.length === 0) return null;
  const s = [...v].sort((a, b) => a - b);
  const mid = Math.floor(s.length / 2);
  return s.length % 2 ? s[mid] : (s[mid - 1] + s[mid]) / 2;
};

/** The honest summary of closed records inside a window. Hypothetical: nothing here was traded. */
export function summarizeShadow(
  closed: readonly ShadowRecord[],
  open: readonly ShadowRecord[],
  opts: { scanIntervalMs: number; windowHours: number; now: number },
): ShadowSummary {
  const since = opts.now - opts.windowHours * 3_600_000;
  const inWindow = closed.filter((r) => r.closedAt !== null && r.closedAt >= since);
  const lifetimes = inWindow.map((r) => r.lifetimeMs);
  return {
    count: inWindow.length,
    openNow: open.length,
    medianLifetimeMs: median(lifetimes),
    longestLifetimeMs: lifetimes.length ? Math.max(...lifetimes) : null,
    seenMoreThanOnce: inWindow.filter((r) => r.scans > 1).length,
    outlivedRoundTrip: inWindow.filter((r) => r.buyRttMs !== null && r.sellRttMs !== null && r.lifetimeMs > Math.max(r.buyRttMs, r.sellRttMs)).length,
    hypotheticalProfitUsd: inWindow.reduce((a, r) => a + (r.expectedProfitUsd ?? 0), 0),
    scanIntervalMs: opts.scanIntervalMs,
    windowHours: opts.windowHours,
  };
}
