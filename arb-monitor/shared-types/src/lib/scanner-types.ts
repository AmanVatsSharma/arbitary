import type { ExchangeType } from './shared-types';

/** Why a gap should not be taken at face value. The scanner never drops a row silently: it flags it. */
export type ScanFlag =
  /** Gross gap above the sanity limit: usually the same ticker on two different assets, a halted market or a stale quote. */
  | 'suspicious_gap'
  /** 24h volume on a leg below the minimum. */
  | 'thin'
  /** The exchange does not report a 24h volume for this pair (yet). */
  | 'volume_unknown'
  /** One venue's own bid-ask gap is very wide. */
  | 'wide_spread';

/** What the order books say about trading this gap for real, from walking both books level by level. */
export interface ScanSizing {
  /** Base units that can be bought and sold with every unit still netting positive after both fees. */
  qty: number;
  /** What that costs on the buy side, before fees, in USDT. */
  notionalUsd: number;
  /** Expected net profit in USDT after both taker fees, at the average fill prices. */
  netProfitUsd: number;
  avgBuy: number;
  avgSell: number;
  /** When the books were read (ms since epoch). */
  at: number;
  /** The size was cut by the per-order cap, not by the books. */
  cappedByLimit: boolean;
}

/** The best way to buy and sell one symbol across the exchanges, from top-of-book prices. */
export interface ScanOpportunity {
  symbol: string;
  base: string;
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  /** Price paid (the buy venue's best ask). */
  buyAsk: number;
  /** Price received (the sell venue's best bid). */
  sellBid: number;
  /** (sell bid - buy ask) / buy ask, in basis points. */
  grossBps: number;
  /** Gross minus the taker fee on both legs. Positive means a profit at standard fees. */
  netBps: number;
  /** The two taker fees added up. */
  feeBps: number;
  buyVolume24hUsd: number | null;
  sellVolume24hUsd: number | null;
  /** Age of the older of the two prices, in ms. */
  worstAgeMs: number;
  flags: ScanFlag[];
  /** Present only for candidates close to profitable (the books are read for those alone). */
  sizing?: ScanSizing | null;
}

export interface ScanResult {
  /** When the scan ran (ms since epoch). */
  at: number;
  /** Symbols priced on at least two exchanges. */
  symbolsScanned: number;
  /** How many of those had a positive net gap and no flag. */
  profitableNow: number;
  items: ScanOpportunity[];
}

/** One gap the scanner saw stay open: a would-be trade, never a real one. */
export interface ShadowRecord {
  id: string;
  symbol: string;
  buyExchange: ExchangeType;
  sellExchange: ExchangeType;
  openedAt: number;
  /** The last scan that still saw it open. */
  lastSeenAt: number;
  /** Set when it closed. */
  closedAt: number | null;
  /** lastSeenAt - openedAt: 0 means it was seen in one scan only (so it lived under one scan interval). */
  lifetimeMs: number;
  /** Scans that saw it open. */
  scans: number;
  netBpsAtOpen: number;
  peakNetBps: number;
  buyAskAtOpen: number;
  sellBidAtOpen: number;
  /** From the order books at the open, when they were read. */
  sizedQty: number | null;
  sizedNotionalUsd: number | null;
  expectedProfitUsd: number | null;
  /** Round-trip times of the two venues when it opened (ms), the delay an order would have faced. */
  buyRttMs: number | null;
  sellRttMs: number | null;
}

export interface ShadowSummary {
  /** Closed records in the window. */
  count: number;
  /** Records still open now. */
  openNow: number;
  medianLifetimeMs: number | null;
  longestLifetimeMs: number | null;
  /** Records that were still open at a later scan than the one that found them. */
  seenMoreThanOnce: number;
  /** Records whose lifetime exceeded both venues' round trips (only knowable when the lifetime is measured, see scanIntervalMs). */
  outlivedRoundTrip: number;
  /** Sum of the expected profits at the sized quantity: hypothetical. */
  hypotheticalProfitUsd: number;
  /** Scan interval: the finest lifetime that can be told apart. */
  scanIntervalMs: number;
  windowHours: number;
}

export interface ShadowPayload {
  open: ShadowRecord[];
  recent: ShadowRecord[];
  summary: ShadowSummary;
}

export interface ScannerStatus {
  enabled: boolean;
  lastScanAt: number | null;
  scanIntervalMs: number;
  /** Taker fee per exchange the net figures assume, in bps. */
  feeBps: Record<string, number>;
  limits: { maxGrossBps: number; minVolumeUsd: number; maxSpreadBps: number; maxNotionalUsd: number };
}
