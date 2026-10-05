import type { Confidence, ExchangeType, FollowStats, Verdict, VenueFeedHealth } from '@arb-monitor/shared-types';
import { exchangeLabel } from './exchange-meta';
import { DEFAULT_FEE_BPS } from './follow-form';
import { fmtMoney } from './format';

/* Plain-language layer for the Lead-Lag Simple view. Pure functions: no React, no fetching. */

/** The same threshold the server's follow verdict uses before it will say anything. */
export const MIN_TRADES = 10;
/** A human blink, for scale next to a head start measured in milliseconds. */
export const BLINK_MS = 300;
export const NOTIONALS = [1_000, 10_000, 100_000] as const;
export const DEFAULT_NOTIONAL = 10_000;

/** 1 basis point is $1 per $10,000 traded. */
export const bpsToUsd = (bps: number, notional: number): number => (bps * notional) / 10_000;

/** Whole dollars with grouping, for trade sizes: $10,000. */
export const usdWhole = (n: number): string => `$${n.toLocaleString('en-US')}`;

/** A fee in basis points as the percentage on a fee schedule: 10 becomes 0.10%. */
export function feePercent(bps: number): string {
  return bps === 0 ? '0%' : `${(bps / 100).toFixed(2)}%`;
}

export type FeeId = 'standard' | 'discounted' | 'zero';

export interface FeeChoice {
  id: FeeId;
  label: string;
  bpsPerSide: number;
}

/** The fee levels the Simple view offers, starting from the follower's standard taker fee. */
export function feeChoices(follower: ExchangeType): FeeChoice[] {
  const standard = DEFAULT_FEE_BPS[follower];
  return [
    { id: 'standard', label: `Standard (${feePercent(standard)})`, bpsPerSide: standard },
    { id: 'discounted', label: `Discounted (${feePercent(3)})`, bpsPerSide: 3 },
    { id: 'zero', label: 'Zero fee', bpsPerSide: 0 },
  ];
}

export function sureLabel(c: Confidence): string {
  return { high: 'High', moderate: 'Moderate', low: 'Low', none: 'Not enough data' }[c];
}

const roundTo10 = (ms: number) => Math.max(10, Math.round(ms / 10) * 10);

function joinNames(names: string[]): string {
  if (names.length <= 1) return names[0] ?? '';
  return `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** Who shows a price move first and how much later the others see it, in one short paragraph. */
export function firstMoverSentence(v: Verdict): string {
  if (v.confidence === 'none' || v.kind === 'inconclusive') {
    return 'Not enough data yet to say which exchange shows price moves first. Keep this page open for a few minutes.';
  }
  if (v.kind === 'simultaneous' || v.leaders.length === 0) {
    return 'The exchanges show price moves at almost the same moment, so none of them is clearly first.';
  }
  const names = v.leaders.map(exchangeLabel);
  const first = `${joinNames(names)} ${names.length > 1 ? 'show' : 'shows'} price moves first.`;
  if (v.followers.length === 0) return first;
  const later = v.followers.map((f) => `${exchangeLabel(f.venue)} about ${roundTo10(f.lagMs)} ms later`);
  return `${first} The same move reaches ${joinNames(later)}. A blink takes about ${BLINK_MS} ms.`;
}

/** The same threshold the server uses before it warns that a feed is too coarse for fine timing. */
export const COARSE_FEED_MS = 90;

/**
 * Honesty note for the Simple view: a head start measured on a venue that only reports every ~100 ms
 * (MEXC) or more is only approximate. Only venues named in the answer are mentioned, in one line.
 */
export function timingCaveat(v: Verdict, feeds: VenueFeedHealth[]): string | null {
  const named = new Set<ExchangeType>([...v.leaders, ...v.followers.map((f) => f.venue)]);
  const coarse = feeds.filter((f) => named.has(f.venue) && f.resolutionMs !== null && f.resolutionMs >= COARSE_FEED_MS);
  if (coarse.length === 0) return null;
  if (coarse.length === 1) {
    const f = coarse[0];
    return `${exchangeLabel(f.venue)} sends prices about every ${roundTo10(f.resolutionMs as number)} ms, so its timing is only approximate.`;
  }
  const parts = coarse.map((f) => `${exchangeLabel(f.venue)} (about every ${roundTo10(f.resolutionMs as number)} ms)`);
  return `${joinNames(parts)} send prices in steps, so their timing is only approximate.`;
}

export type MoneyKind = 'insufficient' | 'no-gain' | 'loss' | 'even' | 'gain';

export interface MoneyAnswer {
  kind: MoneyKind;
  headline: string;
  /** An extra sentence when there is not enough data; empty otherwise. */
  detail: string;
  /** Dollars for one round trip at the chosen trade size; null when there is not enough data. */
  grossUsd: number | null;
  feesUsd: number | null;
  netUsd: number | null;
  /** The assumed fee for one side (entry or exit) in dollars. */
  feePerSideUsd: number;
  /** "What would change that": one or two sentences, empty until there is something to say. */
  whatWouldChange: string;
  caveat: string;
}

/**
 * Turns a follow study's average into dollars for one round trip. The study charges the fee twice
 * (entry and exit), so net is gross minus two fees and any fee level can be tried without asking the
 * server again. A net that rounds to $0.00 is called "broken even", matching what the tiles display.
 */
export function moneyAnswer(stats: FollowStats, feeBpsPerSide: number, notional: number): MoneyAnswer {
  const feePerSideUsd = bpsToUsd(feeBpsPerSide, notional);
  const gross = stats.meanGrossBps;

  if (stats.traded < MIN_TRADES || gross === null) {
    return {
      kind: 'insufficient',
      headline: 'Not enough data yet',
      detail:
        stats.traded < MIN_TRADES
          ? `Only ${stats.traded} simulated trade${stats.traded === 1 ? '' : 's'} so far; at least ${MIN_TRADES} are needed before this means anything. Keep this page open for a few minutes.`
          : 'The replay has no priced trades yet. Keep this page open for a few minutes.',
      grossUsd: null,
      feesUsd: null,
      netUsd: null,
      feePerSideUsd,
      whatWouldChange: '',
      caveat: '',
    };
  }

  const grossUsd = bpsToUsd(gross, notional);
  const feesUsd = 2 * feePerSideUsd;
  const netUsd = grossUsd - feesUsd;

  const kind: MoneyKind = gross <= 0 ? 'no-gain' : Math.abs(netUsd) < 0.005 ? 'even' : netUsd > 0 ? 'gain' : 'loss';
  const headline = {
    'no-gain': 'Copying it earns nothing, even before fees',
    loss: 'You would have lost money',
    even: 'You would have broken even',
    gain: 'You would have made money on average',
  }[kind];

  let whatWouldChange: string;
  if (gross <= 0) {
    whatWouldChange = 'Lower fees would not help in this window: there is no gain to protect, even before fees.';
  } else {
    const breakEvenUsd = bpsToUsd(gross / 2, notional);
    if (feePerSideUsd <= breakEvenUsd) {
      whatWouldChange = `Fees up to ${fmtMoney(breakEvenUsd)} each way on ${usdWhole(notional)} still leave a gain. The assumed fee, ${fmtMoney(feePerSideUsd)} each way, is within that.`;
    } else {
      const ratio = feeBpsPerSide / (gross / 2);
      const times = ratio >= 10 ? String(Math.round(ratio)) : ratio.toFixed(1);
      whatWouldChange = `To break even, fees would have to be ${fmtMoney(breakEvenUsd)} or less each way on ${usdWhole(notional)}. The assumed fee is ${fmtMoney(feePerSideUsd)} each way, about ${times} times too high.`;
    }
  }

  const caveat = `${feeBpsPerSide === 0 ? 'A zero fee is a best case; check what your account actually pays. ' : ''}This is the average of ${stats.traded} simulated trades on recorded data. Single trades lose even when the average gains. Queue position and slippage are not modelled, so live results would be worse.`;

  return { kind, headline, detail: '', grossUsd, feesUsd, netUsd, feePerSideUsd, whatWouldChange, caveat };
}

export const copyingSentence = (leader: ExchangeType, follower: ExchangeType): string =>
  `Copying ${exchangeLabel(leader)}'s moves on ${exchangeLabel(follower)}.`;

export function executableSentence(follower: ExchangeType): string {
  return follower === 'binance'
    ? 'Binance is the slower exchange here, and it is the one this platform can place orders on.'
    : `This platform can only place orders on Binance, so copying on ${exchangeLabel(follower)} is analysis only.`;
}
