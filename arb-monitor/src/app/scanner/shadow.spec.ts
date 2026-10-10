import type { ExchangeType, ScanOpportunity, ScanSizing, ShadowRecord } from '@arb-monitor/shared-types';
import { ShadowTracker, summarizeShadow } from './shadow';

const opp = (over: Partial<ScanOpportunity> = {}): ScanOpportunity => ({
  symbol: 'XYZUSDT', base: 'XYZ', buyExchange: 'kucoin', sellExchange: 'mexc', buyAsk: 99.95, sellBid: 100.5,
  grossBps: 55, netBps: 40, feeBps: 15, buyVolume24hUsd: 5_000_000, sellVolume24hUsd: 5_000_000, worstAgeMs: 500, flags: [], ...over,
});

const sizing: ScanSizing = { qty: 5, notionalUsd: 500, netProfitUsd: 1.9, avgBuy: 100, avgSell: 100.5, at: 1, cappedByLimit: false };

function make() {
  let n = 0;
  const tracker = new ShadowTracker({ openAtNetBps: 0, closeBelowNetBps: -1 }, () => `id${++n}`);
  const rtt = (e: ExchangeType): number | null => ({ binance: 60, okx: 140, kucoin: 140, mexc: 13 })[e];
  return { tracker, rtt };
}

describe('ShadowTracker: opening', () => {
  it('opens a record when a clean opportunity reaches the open threshold', () => {
    const { tracker, rtt } = make();
    const r = tracker.update([opp()], 1000, rtt);
    expect(r.opened).toHaveLength(1);
    expect(r.opened[0]).toMatchObject({
      id: 'id1', symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', openedAt: 1000, lastSeenAt: 1000, closedAt: null,
      lifetimeMs: 0, scans: 1, netBpsAtOpen: 40, peakNetBps: 40, buyAskAtOpen: 99.95, sellBidAtOpen: 100.5, buyRttMs: 140, sellRttMs: 13,
    });
    expect(tracker.open()).toHaveLength(1);
  });

  it('does not open for a loss, or for a flagged row however good it looks', () => {
    const { tracker, rtt } = make();
    expect(tracker.update([opp({ netBps: -3 })], 1000, rtt).opened).toEqual([]);
    expect(tracker.update([opp({ flags: ['suspicious_gap'] }), opp({ symbol: 'B', flags: ['thin'] })], 2000, rtt).opened).toEqual([]);
  });

  it('copies the order-book sizing when it has it, and fills it in later when it only arrives on a later scan', () => {
    const { tracker, rtt } = make();
    tracker.update([opp({ sizing })], 1000, rtt);
    expect(tracker.open()[0]).toMatchObject({ sizedQty: 5, sizedNotionalUsd: 500, expectedProfitUsd: 1.9 });

    const b = make();
    b.tracker.update([opp()], 1000, b.rtt);
    expect(b.tracker.open()[0]).toMatchObject({ sizedQty: null, expectedProfitUsd: null });
    b.tracker.update([opp({ sizing })], 4000, b.rtt);
    expect(b.tracker.open()[0]).toMatchObject({ sizedQty: 5, expectedProfitUsd: 1.9 });
  });

  it('keeps routes of the same symbol apart', () => {
    const { tracker, rtt } = make();
    tracker.update([opp(), opp({ buyExchange: 'okx', sellExchange: 'binance' })], 1000, rtt);
    expect(tracker.open()).toHaveLength(2);
  });
});

describe('ShadowTracker: staying open and closing (with a one-bp hysteresis)', () => {
  it('updates the peak, the last scan that saw it, the scan count and the lifetime while it stays open', () => {
    const { tracker, rtt } = make();
    tracker.update([opp({ netBps: 10 })], 1000, rtt);
    tracker.update([opp({ netBps: 25 })], 4000, rtt);
    tracker.update([opp({ netBps: 5 })], 7000, rtt);
    const rec = tracker.open()[0];
    expect(rec).toMatchObject({ netBpsAtOpen: 10, peakNetBps: 25, lastSeenAt: 7000, lifetimeMs: 6000, scans: 3 });
  });

  it('stays open between 0 and -1 bp (a flicker is not a new event) and closes below -1', () => {
    const { tracker, rtt } = make();
    tracker.update([opp({ netBps: 4 })], 1000, rtt);
    expect(tracker.update([opp({ netBps: -0.5 })], 4000, rtt).closed).toEqual([]);
    const r = tracker.update([opp({ netBps: -1.5 })], 7000, rtt);
    expect(r.closed).toHaveLength(1);
    // last seen open at the 4000 scan; noticed closed at 7000
    expect(r.closed[0]).toMatchObject({ lastSeenAt: 4000, closedAt: 7000, lifetimeMs: 3000, scans: 2 });
    expect(tracker.open()).toEqual([]);
  });

  it('closes when the opportunity is no longer in the scan (stale quote, symbol gone, a different best route)', () => {
    const { tracker, rtt } = make();
    tracker.update([opp()], 1000, rtt);
    const r = tracker.update([], 4000, rtt);
    expect(r.closed).toHaveLength(1);
    expect(r.closed[0]).toMatchObject({ closedAt: 4000, lifetimeMs: 0, scans: 1 }); // seen in one scan only
  });

  it('closes when a flag appears on it', () => {
    const { tracker, rtt } = make();
    tracker.update([opp()], 1000, rtt);
    expect(tracker.update([opp({ flags: ['wide_spread'] })], 4000, rtt).closed).toHaveLength(1);
  });

  it('reopens as a new record after closing, with a new id', () => {
    const { tracker, rtt } = make();
    tracker.update([opp()], 1000, rtt);
    tracker.update([], 4000, rtt);
    const r = tracker.update([opp()], 7000, rtt);
    expect(r.opened[0].id).toBe('id2');
  });
});

describe('summarizeShadow', () => {
  const rec = (over: Partial<ShadowRecord>): ShadowRecord => ({
    id: 'x', symbol: 'A', buyExchange: 'kucoin', sellExchange: 'mexc', openedAt: 0, lastSeenAt: 0, closedAt: 1000, lifetimeMs: 0, scans: 1,
    netBpsAtOpen: 5, peakNetBps: 5, buyAskAtOpen: 1, sellBidAtOpen: 1, sizedQty: 1, sizedNotionalUsd: 100, expectedProfitUsd: 0.5, buyRttMs: 140, sellRttMs: 13, ...over,
  });
  const NOW = 10 * 3_600_000;

  it('counts, takes the median and longest lifetime, and sums the hypothetical profit', () => {
    const records = [
      rec({ lifetimeMs: 0, closedAt: NOW - 1000 }),
      rec({ lifetimeMs: 3000, scans: 2, closedAt: NOW - 2000, expectedProfitUsd: 1.5 }),
      rec({ lifetimeMs: 9000, scans: 4, closedAt: NOW - 3000, expectedProfitUsd: null }),
    ];
    const s = summarizeShadow(records, [], { scanIntervalMs: 3000, windowHours: 24, now: NOW });
    expect(s).toMatchObject({ count: 3, openNow: 0, medianLifetimeMs: 3000, longestLifetimeMs: 9000, seenMoreThanOnce: 2, hypotheticalProfitUsd: 2, scanIntervalMs: 3000, windowHours: 24 });
  });

  it('counts a record as having outlived the round trip only when its lifetime beats both venues', () => {
    const records = [
      rec({ lifetimeMs: 3000, buyRttMs: 140, sellRttMs: 13 }), // 3000 > 140: yes
      rec({ lifetimeMs: 100, buyRttMs: 140, sellRttMs: 13 }), // 100 < 140: no
      rec({ lifetimeMs: 3000, buyRttMs: null, sellRttMs: 13 }), // unknown delay: not counted
    ];
    expect(summarizeShadow(records, [], { scanIntervalMs: 3000, windowHours: 24, now: NOW }).outlivedRoundTrip).toBe(1);
  });

  it('only counts records that closed inside the window', () => {
    const records = [rec({ closedAt: NOW - 1000 }), rec({ closedAt: NOW - 30 * 3_600_000 })];
    expect(summarizeShadow(records, [], { scanIntervalMs: 3000, windowHours: 24, now: NOW }).count).toBe(1);
  });

  it('is calm with nothing recorded', () => {
    const s = summarizeShadow([], [rec({ closedAt: null })], { scanIntervalMs: 3000, windowHours: 24, now: NOW });
    expect(s).toMatchObject({ count: 0, openNow: 1, medianLifetimeMs: null, longestLifetimeMs: null, hypotheticalProfitUsd: 0 });
  });
});
