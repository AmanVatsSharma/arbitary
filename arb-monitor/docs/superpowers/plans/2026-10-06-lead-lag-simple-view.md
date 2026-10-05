# Lead-Lag Simple and Pro Views Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Give `/lead-lag` a Simple view (default) that answers four questions in plain language and dollars, and keep today's page as the Pro view.

**Architecture:** All wording and dollar maths lives in one pure module, `lib/plain-language.ts`, covered by jest. Two presentational views (`SimpleView`, `ProView`) are fed by one client component that owns the hooks and state, so switching views never refetches. The page itself becomes a thin server component that wraps the client in `Suspense` (needed for `useSearchParams`). No backend change.

**Tech Stack:** Next.js 15 app router, React 19, TypeScript 5.9 (strict), CSS modules, jest (run from `arb-monitor/` with `jest.backend.config.js`).

Spec: `docs/superpowers/specs/2026-10-06-lead-lag-simple-view-design.md`.

**Conventions to respect** (from `CLAUDE.md`): UI spec files use relative imports only and no React; no emoji, arrows or pictographs in any source file (`lib/no-emoji.spec.ts` fails the run); money goes through `fmtMoney` / `fmtSignedMoney`; green/red only mean gain/loss; commit after each task with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; do not push or deploy.

All paths below are relative to `arb-monitor/` unless noted; run commands from `arb-monitor/`.

---

## File structure

| File | Action | Responsibility |
|---|---|---|
| `arb-monitor-ui/src/lib/plain-language.ts` | create | Dollar maths, fee choices, the first-mover sentence, the money answer |
| `arb-monitor-ui/src/lib/plain-language.spec.ts` | create | Tests for all of the above |
| `arb-monitor-ui/src/components/leadlag/simple.module.css` | create | Styles for the Simple view |
| `arb-monitor-ui/src/components/leadlag/WouldItPay.tsx` | create | Trade-size and fee choice, three tiles, "what would change that" |
| `arb-monitor-ui/src/components/leadlag/SimpleView.tsx` | create | The five Simple blocks |
| `arb-monitor-ui/src/components/leadlag/ProView.tsx` | create | Today's page body, moved from `page.tsx` |
| `arb-monitor-ui/src/components/leadlag/LeadLagClient.tsx` | create | State, hooks, Simple/Pro switch, URL sync |
| `arb-monitor-ui/src/app/lead-lag/page.tsx` | replace | Thin server wrapper with `Suspense` |
| `../CLAUDE.md` (repo root) | modify | Lead-Lag page notes, test baseline |

---

### Task 1: Plain-language module

**Files:**
- Create: `arb-monitor-ui/src/lib/plain-language.ts`
- Test: `arb-monitor-ui/src/lib/plain-language.spec.ts`

- [ ] **Step 1: Write the failing test**

Create `arb-monitor-ui/src/lib/plain-language.spec.ts`:

```ts
import type { FollowStats, Verdict } from '@arb-monitor/shared-types';
import {
  bpsToUsd,
  copyingSentence,
  executableSentence,
  feeChoices,
  feePercent,
  firstMoverSentence,
  moneyAnswer,
  sureLabel,
  usdWhole,
} from './plain-language';

const verdict = (over: Partial<Verdict> = {}): Verdict => ({
  kind: 'leader',
  headline: 'x',
  detail: 'y',
  confidence: 'high',
  leader: 'binance',
  leaders: ['binance'],
  followers: [{ venue: 'kucoin', lagMs: 43, confidence: 'high' }],
  fitErrorMs: 5,
  ...over,
});

const stats = (over: Partial<FollowStats> = {}): FollowStats => ({
  detected: 40,
  traded: 30,
  caughtUp: 10,
  noData: 0,
  winRateGross: 0.6,
  winRateNet: 0.1,
  meanGrossBps: 0.6,
  medianGrossBps: 0.5,
  meanNetBps: -19.4,
  totalNetBps: -582,
  breakEvenFeeBpsPerSide: 0.3,
  medianResponseMs: 40,
  ...over,
});

describe('dollar maths', () => {
  it('treats 1 bp as $1 per $10,000', () => {
    expect(bpsToUsd(1, 10_000)).toBeCloseTo(1, 10);
    expect(bpsToUsd(0.6, 10_000)).toBeCloseTo(0.6, 10);
    expect(bpsToUsd(0.6, 100_000)).toBeCloseTo(6, 10);
    expect(bpsToUsd(-2, 1_000)).toBeCloseTo(-0.2, 10);
  });

  it('formats trade sizes and fee percentages', () => {
    expect(usdWhole(10_000)).toBe('$10,000');
    expect(usdWhole(1_000)).toBe('$1,000');
    expect(feePercent(10)).toBe('0.10%');
    expect(feePercent(5)).toBe('0.05%');
    expect(feePercent(3)).toBe('0.03%');
    expect(feePercent(0)).toBe('0%');
  });

  it('offers the standard fee of the follower, a discount and zero', () => {
    const okx = feeChoices('okx');
    expect(okx.map((f) => f.id)).toEqual(['standard', 'discounted', 'zero']);
    expect(okx.map((f) => f.bpsPerSide)).toEqual([10, 3, 0]);
    expect(okx[0].label).toBe('Standard (0.10%)');
    expect(feeChoices('mexc')[0].bpsPerSide).toBe(5);
    expect(feeChoices('mexc')[0].label).toBe('Standard (0.05%)');
  });
});

describe('who moves first, in a sentence', () => {
  it('names one leader and how much later the others see the move', () => {
    expect(firstMoverSentence(verdict())).toBe(
      'Binance shows price moves first. The same move reaches KuCoin about 40 ms later. A blink takes about 300 ms.',
    );
  });

  it('names leaders that move together and lists every follower', () => {
    const v = verdict({
      leaders: ['binance', 'okx'],
      followers: [
        { venue: 'kucoin', lagMs: 43, confidence: 'high' },
        { venue: 'mexc', lagMs: 88, confidence: 'moderate' },
      ],
    });
    expect(firstMoverSentence(v)).toBe(
      'Binance and OKX show price moves first. The same move reaches KuCoin about 40 ms later and MEXC about 90 ms later. A blink takes about 300 ms.',
    );
  });

  it('never shows a head start under 10 ms', () => {
    const v = verdict({ followers: [{ venue: 'okx', lagMs: 3, confidence: 'low' }] });
    expect(firstMoverSentence(v)).toContain('OKX about 10 ms later');
  });

  it('names nobody when there is no signal', () => {
    const v = verdict({ kind: 'inconclusive', confidence: 'none', leaders: [], leader: null, followers: [] });
    const s = firstMoverSentence(v);
    expect(s).toMatch(/^Not enough data yet/);
    expect(s).not.toMatch(/Binance|OKX|KuCoin|MEXC/);
  });

  it('says so when the exchanges move together', () => {
    const v = verdict({ kind: 'simultaneous', leaders: [], leader: null, followers: [] });
    expect(firstMoverSentence(v)).toContain('almost the same moment');
  });

  it('puts confidence in plain words', () => {
    expect(sureLabel('high')).toBe('High');
    expect(sureLabel('moderate')).toBe('Moderate');
    expect(sureLabel('low')).toBe('Low');
    expect(sureLabel('none')).toBe('Not enough data');
  });
});

describe('would copying it make money', () => {
  it('shows a loss when the standard fee is far above the break-even fee', () => {
    const a = moneyAnswer(stats(), 10, 10_000);
    expect(a.kind).toBe('loss');
    expect(a.headline).toBe('You would have lost money');
    expect(a.grossUsd).toBeCloseTo(0.6, 10);
    expect(a.feesUsd).toBeCloseTo(20, 10);
    expect(a.netUsd).toBeCloseTo(-19.4, 10);
    expect(a.feePerSideUsd).toBeCloseTo(10, 10);
    expect(a.whatWouldChange).toContain('$0.30');
    expect(a.whatWouldChange).toContain('$10.00');
    expect(a.whatWouldChange).toContain('about 33 times too high');
    expect(a.caveat).toContain('30 simulated trades');
    expect(a.caveat).toContain('not modelled');
  });

  it('scales every figure with the trade size', () => {
    const a = moneyAnswer(stats(), 10, 100_000);
    expect(a.grossUsd).toBeCloseTo(6, 10);
    expect(a.feesUsd).toBeCloseTo(200, 10);
    expect(a.netUsd).toBeCloseTo(-194, 10);
  });

  it('shows a gain with zero fees, and flags zero fees as a best case', () => {
    const a = moneyAnswer(stats(), 0, 10_000);
    expect(a.kind).toBe('gain');
    expect(a.headline).toBe('You would have made money on average');
    expect(a.netUsd).toBeCloseTo(0.6, 10);
    expect(a.whatWouldChange).toContain('$0.30');
    expect(a.whatWouldChange).toContain('still leave a gain');
    expect(a.caveat).toContain('best case');
  });

  it('says broken even when the net rounds to zero dollars', () => {
    const a = moneyAnswer(stats(), 0.3, 10_000);
    expect(a.kind).toBe('even');
    expect(a.headline).toBe('You would have broken even');
  });

  it('says there is nothing to protect when copying earns nothing before fees', () => {
    const a = moneyAnswer(stats({ meanGrossBps: -0.2, meanNetBps: -20.2 }), 10, 10_000);
    expect(a.kind).toBe('no-gain');
    expect(a.headline).toBe('Copying it earns nothing, even before fees');
    expect(a.grossUsd).toBeCloseTo(-0.2, 10);
    expect(a.whatWouldChange).toContain('no gain to protect');
  });

  it('shows no dollar figures without enough simulated trades', () => {
    const a = moneyAnswer(stats({ traded: 4 }), 10, 10_000);
    expect(a.kind).toBe('insufficient');
    expect(a.headline).toBe('Not enough data yet');
    expect(a.detail).toContain('Only 4 simulated trades');
    expect(a.grossUsd).toBeNull();
    expect(a.feesUsd).toBeNull();
    expect(a.netUsd).toBeNull();
    expect(a.whatWouldChange).toBe('');
  });

  it('handles a missing average without inventing one', () => {
    const a = moneyAnswer(stats({ meanGrossBps: null, meanNetBps: null }), 10, 10_000);
    expect(a.kind).toBe('insufficient');
    expect(a.netUsd).toBeNull();
  });
});

describe('the pair and who can trade', () => {
  it('names the pair being replayed', () => {
    expect(copyingSentence('binance', 'kucoin')).toBe("Copying Binance's moves on KuCoin.");
  });

  it('says only Binance can be traded here', () => {
    expect(executableSentence('binance')).toContain('can place orders on');
    expect(executableSentence('okx')).toContain('analysis only');
    expect(executableSentence('okx')).toContain('OKX');
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/plain-language.spec.ts`
Expected: FAIL, "Cannot find module './plain-language'".

- [ ] **Step 3: Write the implementation**

Create `arb-monitor-ui/src/lib/plain-language.ts`:

```ts
import type { Confidence, ExchangeType, FollowStats, Verdict } from '@arb-monitor/shared-types';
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
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/plain-language.spec.ts`
Expected: PASS, 18 tests in 4 describe blocks (all green).

- [ ] **Step 5: Run the emoji guard and the UI type-check**

Run: `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/no-emoji.spec.ts && (cd arb-monitor-ui && npm run typecheck)`
Expected: PASS, then the type-check exits 0 with no output.

- [ ] **Step 6: Commit**

```bash
git add arb-monitor/arb-monitor-ui/src/lib/plain-language.ts arb-monitor/arb-monitor-ui/src/lib/plain-language.spec.ts
git commit -m "feat(ui): plain-language and dollar maths for the Lead-Lag Simple view" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

(Run `git` from the repository root, `arbitary/`, where these paths are valid.)

---

### Task 2: Simple view components

**Files:**
- Create: `arb-monitor-ui/src/components/leadlag/simple.module.css`
- Create: `arb-monitor-ui/src/components/leadlag/WouldItPay.tsx`
- Create: `arb-monitor-ui/src/components/leadlag/SimpleView.tsx`

- [ ] **Step 1: Write the styles**

Create `arb-monitor-ui/src/components/leadlag/simple.module.css`:

```css
/* Simple view of the Lead-Lag page. Tokens only; green/red come from Kpi tones. */
.sentence {
  margin: 10px 0 0;
  max-width: 62ch;
  color: var(--text-primary);
  font-size: 20px;
  line-height: 1.45;
}

.copying {
  margin: 0 0 14px;
  color: var(--text-secondary);
  font-size: 13px;
  line-height: 1.5;
}

.controls {
  display: flex;
  flex-wrap: wrap;
  gap: 14px 24px;
  margin-bottom: 16px;
}

.controlLabel {
  display: block;
  margin-bottom: 6px;
  color: var(--text-secondary);
  font-size: 12px;
  font-weight: 500;
}

.tiles {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

@media (max-width: 700px) {
  .tiles {
    grid-template-columns: 1fr;
  }
}

.change {
  margin: 16px 0 0;
  color: var(--text-primary);
  font-size: 14px;
  line-height: 1.55;
}

.caveat {
  margin: 10px 0 0;
  color: var(--text-tertiary);
  font-size: 12px;
  line-height: 1.5;
}

.notEnough {
  margin: 0;
  color: var(--text-secondary);
  font-size: 14px;
  line-height: 1.55;
}

.footnote {
  margin: 0;
  color: var(--text-tertiary);
  font-size: 12px;
  line-height: 1.5;
}
```

- [ ] **Step 2: Write the "would it pay" block**

Create `arb-monitor-ui/src/components/leadlag/WouldItPay.tsx`:

```tsx
'use client';

import { useState } from 'react';
import type { FollowParams, FollowStudy } from '@arb-monitor/shared-types';
import { describeError } from '../../lib/error-messages';
import { sameParams } from '../../lib/follow-form';
import { fmtMoney, fmtSignedMoney } from '../../lib/format';
import {
  copyingSentence,
  DEFAULT_NOTIONAL,
  executableSentence,
  feeChoices,
  moneyAnswer,
  NOTIONALS,
  usdWhole,
  type FeeId,
} from '../../lib/plain-language';
import type { Resource } from '../../lib/use-resource';
import { InlineAlert, Kpi, Panel, SegmentedControl, Skeleton } from '../ui';
import simple from './simple.module.css';

/**
 * "Would copying it make money?" in dollars for one round trip. The fee level is chosen here and
 * applied locally (net = gross minus two fees), so trying another level never asks the server again.
 */
export function WouldItPay({ study, follow }: { study: Resource<FollowStudy>; follow: FollowParams }) {
  const [notional, setNotional] = useState<number>(DEFAULT_NOTIONAL);
  const [feeId, setFeeId] = useState<FeeId>('standard');

  const s = study.data;
  const leader = s?.params.leader ?? follow.leader;
  const follower = s?.params.follower ?? follow.follower;
  const fees = feeChoices(follower);
  const fee = fees.find((f) => f.id === feeId) ?? fees[0];
  const answer = s ? moneyAnswer(s.stats, fee.bpsPerSide, notional) : null;
  const stale = !!s && !sameParams(s.params, follow);

  return (
    <Panel title="Would copying it make money?">
      <p className={simple.copying}>
        {copyingSentence(leader, follower)} {executableSentence(follower)}
      </p>

      <div className={simple.controls}>
        <div>
          <span className={simple.controlLabel}>Trade size</span>
          <SegmentedControl
            ariaLabel="Trade size"
            value={String(notional)}
            onChange={(v) => setNotional(Number(v))}
            options={NOTIONALS.map((n) => ({ value: String(n), label: usdWhole(n) }))}
          />
        </div>
        <div>
          <span className={simple.controlLabel}>Fee on each trade, each way</span>
          <SegmentedControl ariaLabel="Fee level" value={feeId} onChange={setFeeId} options={fees.map((f) => ({ value: f.id, label: f.label }))} />
        </div>
      </div>

      {study.error && !s && <InlineAlert severity="error" title={describeError(study.error).title} detail={describeError(study.error).detail} />}
      {!s && study.loading && (
        <div aria-busy="true" style={{ display: 'grid', gap: 10 }}>
          <Skeleton width="60%" height={20} />
          <Skeleton width="80%" height={14} />
        </div>
      )}

      {answer && answer.kind === 'insufficient' && (
        <p className={simple.notEnough}>
          <strong>{answer.headline}.</strong> {answer.detail}
        </p>
      )}

      {answer && answer.kind !== 'insufficient' && answer.grossUsd !== null && answer.feesUsd !== null && answer.netUsd !== null && (
        <div style={{ opacity: stale ? 0.55 : 1, transition: 'opacity 120ms' }}>
          <div className={simple.tiles}>
            <Kpi label="Gain before fees" value={fmtSignedMoney(answer.grossUsd)} sub={`One round trip on ${usdWhole(notional)}, after the buy-sell price gap`} />
            <Kpi label="Fees paid" value={fmtMoney(answer.feesUsd)} sub={`${fmtMoney(answer.feePerSideUsd)} to buy and ${fmtMoney(answer.feePerSideUsd)} to sell`} />
            <Kpi
              label="Result"
              value={fmtSignedMoney(answer.netUsd)}
              tone={answer.kind === 'gain' ? 'buy' : answer.kind === 'loss' || answer.kind === 'no-gain' ? 'sell' : undefined}
              sub={answer.headline}
            />
          </div>
          <p className={simple.change}>
            <strong>What would change that.</strong> {answer.whatWouldChange}
          </p>
          <p className={simple.caveat}>{answer.caveat}</p>
        </div>
      )}
    </Panel>
  );
}
```

- [ ] **Step 3: Write the Simple view**

Create `arb-monitor-ui/src/components/leadlag/SimpleView.tsx`:

```tsx
'use client';

import type { FollowParams, FollowStudy, LeadLagOverview } from '@arb-monitor/shared-types';
import { describeError } from '../../lib/error-messages';
import { windowLabel } from '../../lib/leadlag-format';
import { firstMoverSentence, sureLabel } from '../../lib/plain-language';
import type { Resource } from '../../lib/use-resource';
import { Badge, InlineAlert, Panel, Skeleton } from '../ui';
import { LagLadder } from './LagLadder';
import styles from './leadlag.module.css';
import { PriceChartPanel } from './PriceChartPanel';
import simple from './simple.module.css';
import { WouldItPay } from './WouldItPay';

/** The page for someone who has never heard of basis points: four questions, answered in order. */
export function SimpleView({
  overview,
  study,
  follow,
}: {
  overview: Resource<LeadLagOverview>;
  study: Resource<FollowStudy>;
  follow: FollowParams;
}) {
  const { data, error, loading } = overview;

  return (
    <div className={styles.page}>
      <Panel title="Which exchange sees price moves first?">
        {!data && loading && (
          <div aria-busy="true" style={{ display: 'grid', gap: 12 }}>
            <Skeleton width="70%" height={24} />
            <Skeleton width="55%" height={14} />
          </div>
        )}
        {!data && !loading && error && <InlineAlert severity="error" title={describeError(error).title} detail={describeError(error).detail} />}
        {data && (
          <div className={styles.verdict}>
            <div>
              <div className={styles.eyebrow}>
                <Badge tone={data.verdict.confidence === 'none' ? 'neutral' : data.verdict.confidence === 'low' ? 'warn' : 'accent'}>
                  How sure: {sureLabel(data.verdict.confidence)}
                </Badge>
                <span>{data.symbol}</span>
                <span>Based on the last {windowLabel(data.windowSec)}</span>
              </div>
              <p className={simple.sentence}>{firstMoverSentence(data.verdict)}</p>
            </div>
            {data.verdict.leaders.length > 0 && (
              <div>
                <div className={styles.ladderTitle}>Head start over the first mover</div>
                <LagLadder verdict={data.verdict} />
              </div>
            )}
          </div>
        )}
      </Panel>

      <PriceChartPanel title="Live: the last 20 seconds on every exchange" windowSec={20} points={400} intervalMs={1000} height={280} />

      <WouldItPay study={study} follow={follow} />

      <p className={simple.footnote}>Replay on recorded data, not a promise. Orders can only be placed on Binance.</p>
    </div>
  );
}
```

- [ ] **Step 4: Type-check**

Run: `cd arb-monitor-ui && npm run typecheck`
Expected: exits 0, no output. If `Panel`/`Kpi`/`Skeleton` props differ from what is used above, fix the call sites to match `components/ui/*.tsx` (do not change the ui components).

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/arb-monitor-ui/src/components/leadlag/simple.module.css arb-monitor/arb-monitor-ui/src/components/leadlag/WouldItPay.tsx arb-monitor/arb-monitor-ui/src/components/leadlag/SimpleView.tsx
git commit -m "feat(ui): Simple view blocks for the Lead-Lag page" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Split the page into Pro view, client and switch

**Files:**
- Create: `arb-monitor-ui/src/components/leadlag/ProView.tsx`
- Create: `arb-monitor-ui/src/components/leadlag/LeadLagClient.tsx`
- Replace: `arb-monitor-ui/src/app/lead-lag/page.tsx`

- [ ] **Step 1: Create the Pro view (today's page body, unchanged in behaviour)**

Create `arb-monitor-ui/src/components/leadlag/ProView.tsx`:

```tsx
'use client';

import type { FollowParams, FollowStudy, LeadLagOverview } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { binAllowed, windowLabel } from '../../lib/leadlag-format';
import type { Resource } from '../../lib/use-resource';
import { SegmentedControl } from '../ui';
import { FeedHealth } from './FeedHealth';
import { FollowLab } from './FollowLab';
import { HowToRead } from './HowToRead';
import { LagCurve } from './LagCurve';
import { LagMatrix, PairTable } from './LagMatrix';
import styles from './leadlag.module.css';
import { PriceChartPanel, type EventMarker } from './PriceChartPanel';
import { VerdictPanel } from './VerdictPanel';

const WINDOWS = ['60', '300', '900'] as const;
const BINS = ['25', '50', '100'] as const;

/** The full analysis: today's page, for questions and deep dives. */
export function ProView({
  windowSec,
  binMs,
  onWindowChange,
  onBinChange,
  overview,
  follow,
  onFollowChange,
  study,
  markers,
}: {
  windowSec: number;
  binMs: number;
  onWindowChange: (sec: number) => void;
  onBinChange: (ms: number) => void;
  overview: Resource<LeadLagOverview>;
  follow: FollowParams;
  onFollowChange: (p: FollowParams) => void;
  study: Resource<FollowStudy>;
  markers: EventMarker[] | undefined;
}) {
  return (
    <div className={styles.page}>
      <div className={styles.filters}>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>History</span>
          <SegmentedControl
            ariaLabel="History window"
            value={String(windowSec)}
            onChange={(v) => onWindowChange(Number(v))}
            options={WINDOWS.map((v) => ({ value: v, label: windowLabel(Number(v)) }))}
          />
        </div>
        <div className={styles.filterGroup}>
          <span className={styles.filterLabel}>Timing resolution</span>
          <SegmentedControl
            ariaLabel="Timing resolution"
            value={String(binMs)}
            onChange={(v) => onBinChange(Number(v))}
            options={BINS.map((v) => ({ value: v, label: `${v} ms`, disabled: !binAllowed(windowSec, Number(v)) }))}
          />
        </div>
      </div>

      <VerdictPanel resource={overview} />

      <PriceChartPanel
        title="Micro-trend scope: the last 20 seconds, live"
        windowSec={20}
        points={400}
        intervalMs={1000}
        height={300}
        markers={markers}
        markerCaption={`Triangles mark micro-trends on ${exchangeLabel(follow.leader)} (at least ${follow.thresholdBps} bps within ${follow.triggerWindowMs} ms), set in the Follow Lab below.`}
      />

      <PriceChartPanel title={`Price, all venues: the last ${windowLabel(windowSec)}`} windowSec={windowSec} points={600} intervalMs={2000} height={300} />

      {overview.data && (
        <div className={styles.twoCol}>
          <LagMatrix overview={overview.data} />
          <LagCurve overview={overview.data} />
        </div>
      )}

      {overview.data && <PairTable overview={overview.data} />}

      <FollowLab params={follow} onChange={onFollowChange} study={study} />

      {overview.data && <FeedHealth overview={overview.data} />}

      <HowToRead />
    </div>
  );
}
```

- [ ] **Step 2: Create the client that owns state, hooks and the switch**

Create `arb-monitor-ui/src/components/leadlag/LeadLagClient.tsx`:

```tsx
'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import type { FollowParams } from '@arb-monitor/shared-types';
import { useFollowStudy, useLeadLagOverview } from '../../hooks/useLeadLag';
import { exchangeLabel } from '../../lib/exchange-meta';
import { defaultFollowParams } from '../../lib/follow-form';
import { binAllowed, fmtBps } from '../../lib/leadlag-format';
import { PageHeader, SegmentedControl } from '../ui';
import type { EventMarker } from './PriceChartPanel';
import { ProView } from './ProView';
import { SimpleView } from './SimpleView';

type View = 'simple' | 'pro';

const VIEWS: Array<{ value: View; label: string }> = [
  { value: 'simple', label: 'Simple' },
  { value: 'pro', label: 'Pro' },
];

const DESCRIPTION: Record<View, string> = {
  simple: 'Which exchange shows a price move first, and would copying it on a slower one make money? Live prices from four exchanges.',
  pro: 'Which exchange shows a price move first, and whether the others can be followed. Measured from live public order-book feeds, all stamped on one clock at this server.',
};

/**
 * Owns the data for both views, so switching between them never refetches. The view is also kept in
 * the address (?view=pro) so a link opens the right one.
 */
export function LeadLagClient() {
  const search = useSearchParams();
  const [view, setView] = useState<View>(() => (search.get('view') === 'pro' ? 'pro' : 'simple'));
  const changeView = (v: View) => {
    setView(v);
    const url = new URL(window.location.href);
    url.searchParams.set('view', v);
    window.history.replaceState(null, '', url);
  };

  const [windowSec, setWindowSec] = useState(300);
  const [binMs, setBinMs] = useState(100);
  const overview = useLeadLagOverview(windowSec, binMs);

  const [follow, setFollow] = useState<FollowParams>(() => defaultFollowParams('binance', 'okx'));
  const study = useFollowStudy(follow);

  // Start the follow pair on the measured leader and its slowest follower, until the user picks their own.
  const touched = useRef(false);
  const verdict = overview.data?.verdict;
  useEffect(() => {
    if (touched.current || !verdict || verdict.leaders.length === 0 || verdict.followers.length === 0) return;
    const leader = verdict.leaders[0];
    const follower = verdict.followers[verdict.followers.length - 1].venue;
    setFollow((p) => (p.leader === leader && p.follower === follower ? p : defaultFollowParams(leader, follower)));
    touched.current = true;
  }, [verdict]);

  // The leader's micro-trends, marked on the live scope so the page tells one story.
  const markers = useMemo<EventMarker[] | undefined>(() => {
    const s = study.data;
    if (!s) return undefined;
    return s.events.map((e) => ({
      t: e.t,
      direction: e.direction,
      title: `${exchangeLabel(s.params.leader)} ${fmtBps(e.leaderMoveBps)} within ${s.params.triggerWindowMs} ms`,
    }));
  }, [study.data]);

  return (
    <>
      <PageHeader
        title="Lead-Lag"
        description={DESCRIPTION[view]}
        actions={<SegmentedControl ariaLabel="View" value={view} onChange={changeView} options={VIEWS} />}
      />
      {view === 'simple' ? (
        <SimpleView overview={overview} study={study} follow={follow} />
      ) : (
        <ProView
          windowSec={windowSec}
          binMs={binMs}
          onWindowChange={(sec) => {
            setWindowSec(sec);
            // A longer window cannot be analysed at the finest resolution: step up to one that works.
            if (!binAllowed(sec, binMs)) setBinMs(50);
          }}
          onBinChange={setBinMs}
          overview={overview}
          follow={follow}
          onFollowChange={(p) => {
            touched.current = true;
            setFollow(p);
          }}
          study={study}
          markers={markers}
        />
      )}
    </>
  );
}
```

- [ ] **Step 3: Replace the page with a thin server wrapper**

Overwrite `arb-monitor-ui/src/app/lead-lag/page.tsx` with:

```tsx
import { Suspense } from 'react';
import { LeadLagClient } from '../../components/leadlag/LeadLagClient';

// useSearchParams (the ?view= switch) needs a Suspense boundary above it.
export default function LeadLagPage() {
  return (
    <Suspense fallback={null}>
      <LeadLagClient />
    </Suspense>
  );
}
```

- [ ] **Step 4: Type-check and run all tests**

Run: `(cd arb-monitor-ui && npm run typecheck) && npx jest -c jest.backend.config.js 2>&1 | tail -8`
Expected: type-check exits 0; jest prints `Test Suites: 56 passed, 56 total` and `Tests: 520 passed` or more (502 existing plus the 18 new; note the actual count for the docs).

- [ ] **Step 5: Production build**

Run: `cd arb-monitor-ui && npm run build 2>&1 | tail -25`
Expected: build succeeds; the route table lists `/lead-lag`; no "useSearchParams should be wrapped in a suspense boundary" error.

- [ ] **Step 6: Commit**

```bash
git add arb-monitor/arb-monitor-ui/src/components/leadlag/ProView.tsx arb-monitor/arb-monitor-ui/src/components/leadlag/LeadLagClient.tsx arb-monitor/arb-monitor-ui/src/app/lead-lag/page.tsx
git commit -m "feat(ui): Simple and Pro views on the Lead-Lag page" -m "Simple is the default and answers four questions in dollars; Pro is the full analysis. Both share one set of data requests; ?view=pro opens Pro directly." -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Verify on live data and update the docs

**Files:**
- Modify: `CLAUDE.md` (repository root `arbitary/CLAUDE.md`)

- [ ] **Step 1: Start the local stack with long limits**

Start the API (`cd arb-monitor && PORT=3999 HOST=127.0.0.1 SSE_PORT=3998 DATABASE_URL=postgres://demo:demo@127.0.0.1:1/demo ARB_MASTER_KEY=<random 32 bytes base64> node dist-temp/src/main.js`, compiled first with `npx tsc -p tsconfig.build.json`) and the UI (`cd arb-monitor-ui && LATENCY_BACKEND_URL=http://127.0.0.1:3999 npm run dev`) as background commands with `timeout` 7200000. Confirm only these two are listening: `netstat -ano | grep -E ":(3001|3999) " | grep LISTEN`. Wait about 5 minutes so the history fills.

- [ ] **Step 2: Check Simple and Pro in a browser at 1440 px and 390 px**

Use the Playwright tools. Open `http://localhost:3001/lead-lag`, then check each item and save screenshots to `.playwright-mcp/arb-screens/` (git-ignored):
- Simple is shown by default; the sentence names the leaders and the followers with a head start; "How sure" is shown.
- Switching to Pro shows today's page; the address becomes `?view=pro`; switching back works; opening `?view=pro` directly shows Pro.
- In Simple, the three tiles change when the trade size and fee level change; at the standard fee the result is a loss and says so in words; at zero fee it is a gain; the "what would change that" sentence updates.
- Consistency with Pro: with the same pair and the standard fee, the Simple "Result" in dollars at $10,000 equals the Follow Lab "Net per trade" in bps (1 bp is $1 per $10,000).
- No horizontal overflow at 390 px; no console errors.

- [ ] **Step 3: Update `CLAUDE.md`**

In the Frontend section of `CLAUDE.md`, change the start of the Lead-Lag page bullet from "**Lead-Lag page** (`app/lead-lag/page.tsx`, `components/leadlag/`). Top to bottom:" to the following (keep the rest of the bullet, which now describes the Pro view):

```
**Lead-Lag page** (`app/lead-lag/page.tsx` is a thin `Suspense` wrapper; `components/leadlag/LeadLagClient.tsx` owns the hooks and the **Simple | Pro** switch, kept in the address as `?view=`). **Simple is the default** (`SimpleView`, `WouldItPay`): who moves first in one sentence plus the head-start ladder, one live 20 s chart, and "Would copying it make money?" in dollars for one round trip at $1,000, $10,000 or $100,000 and three fee levels, applied locally as net = gross minus two fees (`lib/plain-language.ts`, specced: 1 bp is $1 per $10,000; below 10 simulated trades or with no signal it shows no dollar figures and names no leader). **Pro** (`ProView`) is the full analysis, top to bottom:
```

Update the test baseline line: replace "**55 suites, 502 tests, all passing** (38 backend suites under `src/`, 17 UI suites" with the numbers printed by the full run in Task 3 Step 4 (expected 56 suites, 520 tests, 38 backend and 18 UI suites).

- [ ] **Step 4: Stop the local stack by PID and commit**

Find the two node PIDs listening on 3001 and 3999 (`netstat -ano`), confirm each command line belongs to this project (`powershell Get-CimInstance Win32_Process`), then `Stop-Process -Id <pid>` for each; never stop by image name.

```bash
git add CLAUDE.md
git commit -m "docs: Lead-Lag Simple and Pro views, new test baseline" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git status --short
```
Expected: the working tree is clean.

---

## Self-review

**Spec coverage:** switch and default (Task 3 Step 2 `LeadLagClient`, `?view=` via `useSearchParams` and `replaceState`); Pro unchanged (Task 3 Step 1); shared hooks, no refetch (state lives in `LeadLagClient`); Simple blocks 1 to 5 (Task 2 `SimpleView`, `WouldItPay`); plain-language rules including dollars, doubled fee, never promising, insufficient data, zero-fee caveat (Task 1); no emoji (Task 1 Step 5); states loading, error, collecting, stale (Task 2); testing and visual check (Task 3 Steps 4-5, Task 4); commit plan (every task). No gap found.

**Placeholder scan:** no TBD or "handle edge cases" steps; every code step has the code; the only deferred value is the final jest count, which Task 3 Step 4 prints and Task 4 Step 3 copies.

**Type consistency:** `moneyAnswer` returns `MoneyAnswer` with `grossUsd`, `feesUsd`, `netUsd`, `feePerSideUsd`, `whatWouldChange`, `caveat`, `detail`, `headline`, `kind`; `WouldItPay` uses exactly those. `feeChoices` returns `FeeChoice` with `id`, `label`, `bpsPerSide`; `FeeId` is used for the segmented control. `ProView` props (`windowSec`, `binMs`, `onWindowChange`, `onBinChange`, `overview`, `follow`, `onFollowChange`, `study`, `markers`) match what `LeadLagClient` passes. `sameParams` and `DEFAULT_FEE_BPS` exist in `lib/follow-form.ts`; `EventMarker` is exported from `PriceChartPanel`.
