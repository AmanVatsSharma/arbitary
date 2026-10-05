import type { FollowParams, FollowStats, FollowVerdict } from '@arb-monitor/shared-types';
import { VENUE_LABEL } from './tick';

const MIN_TRADES = 10;
const f1 = (v: number) => v.toFixed(1);
const signed = (v: number) => `${v >= 0 ? '+' : ''}${v.toFixed(1)}`;

/** Plain-language reading of a follow study. Never promises a result: it describes a simulation. */
export function buildFollowVerdict(s: FollowStats, p: FollowParams): FollowVerdict {
  if (s.traded < MIN_TRADES || s.meanGrossBps === null || s.meanNetBps === null) {
    return {
      kind: 'insufficient',
      headline: 'Not enough micro-trends to judge',
      detail: `Only ${s.traded} simulated trade${s.traded === 1 ? '' : 's'} (${s.detected} moves of at least ${p.thresholdBps} bps were detected). At least ${MIN_TRADES} are needed to say anything. Lower the threshold or use a longer window.`,
    };
  }

  const resp = s.medianResponseMs !== null ? ` The follower reacts about ${Math.round(s.medianResponseMs)} ms after the leader.` : '';
  const roundTripFee = 2 * p.feeBpsPerSide;
  const winNet = s.winRateNet ?? 0;

  if (s.meanNetBps > 0 && winNet >= 0.5) {
    return {
      kind: 'edge',
      headline: `Net edge after fees: ${signed(s.meanNetBps)} bps per trade`,
      detail: `${s.traded} simulated trades, ${Math.round(winNet * 100)}% profitable after fees.${resp} This is a simulation on recorded data, not a guarantee: queue position, partial fills and latency spikes cost more in live trading.`,
    };
  }

  if (s.meanGrossBps > 0 && s.meanNetBps > 0) {
    return {
      kind: 'no-edge',
      headline: 'Too inconsistent to call an edge',
      detail: `The average trade makes ${signed(s.meanNetBps)} bps after fees, but only ${Math.round(winNet * 100)}% of trades are profitable, which is not dependable.${resp}`,
    };
  }

  if (s.meanGrossBps > 0) {
    const be = s.breakEvenFeeBpsPerSide;
    return {
      kind: 'fees-dominate',
      headline: 'The move can be followed, but fees consume it',
      detail: `The average trade makes ${f1(s.meanGrossBps)} bps before fees, against ${f1(roundTripFee)} bps of round-trip fees, leaving ${signed(s.meanNetBps)} bps.${be !== null ? ` Break-even needs fees of about ${f1(be)} bps per side (maker or volume-tier pricing).` : ''}${resp}`,
    };
  }

  return {
    kind: 'no-edge',
    headline: 'No followable edge in this window',
    detail: `After paying the spread, following ${VENUE_LABEL[p.leader]}'s moves on ${VENUE_LABEL[p.follower]} does not give a positive average. ${VENUE_LABEL[p.follower]} often moves together with ${VENUE_LABEL[p.leader]} (${s.caughtUp} of ${s.detected} moves had already caught up), or the moves are too small to cover the spread.`,
  };
}

/** Caveats that always apply to a follow study, plus the ones that depend on the settings. */
export function buildFollowNotes(p: FollowParams, availableSec: number): string[] {
  const notes = [
    'Simulated on recorded ticks from this server, not a live trade. The spread is paid on entry and exit and the taker fee is charged on both sides; queue position, partial fills and latency spikes are not modelled, so live results would be worse.',
    p.follower === 'binance'
      ? 'Binance is the follower here, the one direction this platform can act on, since Binance is the only venue it can place orders on.'
      : `This platform can only place orders on Binance. With ${VENUE_LABEL[p.follower]} as the follower, this is analysis only.`,
  ];
  if (availableSec < p.windowSec * 0.9) {
    notes.push(`Only ${Math.round(availableSec)} s of history have been collected so far (${p.windowSec} s requested); it fills as the server keeps running.`);
  }
  if (p.latencyMs < 20) {
    notes.push('A reaction time under about 20 ms generally needs servers placed next to the exchange.');
  }
  return notes;
}
