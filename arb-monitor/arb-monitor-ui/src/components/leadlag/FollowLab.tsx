'use client';

import { useEffect, useRef, useState } from 'react';
import type { ExchangeType, FollowEvent, FollowParams, FollowStudy } from '@arb-monitor/shared-types';
import { describeError } from '../../lib/error-messages';
import { EXCHANGE_ORDER, exchangeLabel } from '../../lib/exchange-meta';
import { clampField, DEFAULT_FEE_BPS, FOLLOW_LIMITS, sameParams } from '../../lib/follow-form';
import { fmtBps } from '../../lib/leadlag-format';
import type { Resource } from '../../lib/use-resource';
import { Badge, Button, Field, InlineAlert, Input, Kpi, Panel, SegmentedControl, Select, Skeleton, type Tone } from '../ui';
import { ArrowDownRight, ArrowUpRight } from '../ui/icons';
import table from '../ui/table.module.css';
import { BarChart } from './BarChart';
import styles from './followlab.module.css';
import { LineChart } from './LineChart';

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 19);
const holdLabel = (ms: number) => (ms >= 1000 ? `${ms / 1000} s` : `${ms} ms`);
const fmtPct = (v: number | null) => (v === null ? '-' : `${Math.round(v * 100)}%`);

const OUTCOME: Record<FollowEvent['outcome'], { label: string; tone: Tone }> = {
  traded: { label: 'Traded', tone: 'accent' },
  'caught-up': { label: 'Already moved', tone: 'neutral' },
  'no-data': { label: 'No data', tone: 'warn' },
};

const WINDOWS = ['300', '900', '1800', '3600'] as const;

type Draft = Record<'thresholdBps' | 'triggerWindowMs' | 'latencyMs' | 'holdMs' | 'feeBpsPerSide', string>;

const toDraft = (p: FollowParams): Draft => ({
  thresholdBps: String(p.thresholdBps),
  triggerWindowMs: String(p.triggerWindowMs),
  latencyMs: String(p.latencyMs),
  holdMs: String(p.holdMs),
  feeBpsPerSide: String(p.feeBpsPerSide),
});

function draftToParams(d: Draft, base: FollowParams): FollowParams | null {
  const next: FollowParams = { ...base };
  for (const k of Object.keys(d) as Array<keyof Draft>) {
    const v = clampField(d[k], FOLLOW_LIMITS[k]);
    if (v === null) return null;
    next[k] = v;
  }
  return next;
}

/**
 * "Could this have been traded?" A simulation on the recorded ticks: when the leader moves, buy or
 * sell on the follower after your reaction time, hold, and close. Spread and fees are charged, so
 * the answer is the honest net result, with the fee at which it would break even.
 */
export function FollowLab({
  params,
  onChange,
  study,
}: {
  params: FollowParams;
  onChange: (p: FollowParams) => void;
  study: Resource<FollowStudy>;
}) {
  const [draft, setDraft] = useState<Draft>(toDraft(params));
  const latest = useRef(params);
  latest.current = params;
  const draftNow = useRef(draft);
  draftNow.current = draft;

  // When the page changes the parameters (for example by picking the measured leader and follower), the
  // text fields must follow; otherwise the stale text would be committed back over the new values.
  useEffect(() => {
    const parsed = draftToParams(draftNow.current, params);
    if (parsed && sameParams(parsed, params)) return; // the fields already say this (our own commit)
    setDraft(toDraft(params));
  }, [params]);

  // Text fields commit after a short pause, so typing "1.5" does not fire a request per keystroke.
  useEffect(() => {
    const next = draftToParams(draft, latest.current);
    if (!next) return; // an incomplete entry: wait for a valid one
    if (sameParams(next, latest.current)) return;
    const id = setTimeout(() => onChange(next), 450);
    return () => clearTimeout(id);
  }, [draft, onChange]);

  const set = (k: keyof Draft) => (e: React.ChangeEvent<HTMLInputElement>) => setDraft((d) => ({ ...d, [k]: e.target.value }));
  const venue = (key: 'leader' | 'follower') => (e: React.ChangeEvent<HTMLSelectElement>) => {
    const v = e.target.value as ExchangeType;
    const next = { ...params, [key]: v } as FollowParams;
    if (next.leader === next.follower) return;
    // Switching the follower moves the fee to that venue's standard rate, as the starting point.
    if (key === 'follower') {
      next.feeBpsPerSide = DEFAULT_FEE_BPS[v];
      setDraft((d) => ({ ...d, feeBpsPerSide: String(next.feeBpsPerSide) }));
    }
    onChange(next);
  };

  const s = study.data;
  const stale = !!s && !sameParams(s.params, params);
  const v = s?.verdict;
  const bannerClass = v?.kind === 'edge' ? styles.bannerEdge : v?.kind === 'fees-dominate' ? styles.bannerFees : styles.bannerNone;

  const decayLabels = s?.decay.map((d) => holdLabel(d.holdMs)) ?? [];

  return (
    <Panel
      title="Can the move be followed?"
      actions={
        s ? (
          <Badge tone={s.executableHere ? 'accent' : 'neutral'}>
            {s.executableHere ? 'Executable here: Binance is the follower' : 'Analysis only: orders go to Binance'}
          </Badge>
        ) : undefined
      }
    >
      <div className={styles.controls}>
        <Field label="Leader (moves first)" htmlFor="fl-leader">
          <Select id="fl-leader" value={params.leader} onChange={venue('leader')}>
            {EXCHANGE_ORDER.map((x) => (
              <option key={x} value={x} disabled={x === params.follower}>
                {exchangeLabel(x)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Follower (trade here)" htmlFor="fl-follower">
          <Select id="fl-follower" value={params.follower} onChange={venue('follower')}>
            {EXCHANGE_ORDER.map((x) => (
              <option key={x} value={x} disabled={x === params.leader}>
                {exchangeLabel(x)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Move size (bps)" htmlFor="fl-threshold" hint="At least; 1 bp = 0.01%">
          <Input id="fl-threshold" numeric inputMode="decimal" value={draft.thresholdBps} onChange={set('thresholdBps')} />
        </Field>
        <Field label="Within (ms)" htmlFor="fl-trigger" hint="Time to make that move">
          <Input id="fl-trigger" numeric inputMode="numeric" value={draft.triggerWindowMs} onChange={set('triggerWindowMs')} />
        </Field>
        <Field label="Reaction time (ms)" htmlFor="fl-latency" hint="Detect, decide, send">
          <Input id="fl-latency" numeric inputMode="numeric" value={draft.latencyMs} onChange={set('latencyMs')} />
        </Field>
        <Field label="Hold for (ms)" htmlFor="fl-hold" hint="Then close the position">
          <Input id="fl-hold" numeric inputMode="numeric" value={draft.holdMs} onChange={set('holdMs')} />
        </Field>
        <Field label="Fee per side (bps)" htmlFor="fl-fee" hint="Charged on entry and exit">
          <Input id="fl-fee" numeric inputMode="decimal" value={draft.feeBpsPerSide} onChange={set('feeBpsPerSide')} />
        </Field>
        <div>
          <span style={{ display: 'block', marginBottom: 6, fontSize: 12, fontWeight: 500, color: 'var(--text-secondary)' }}>History</span>
          <SegmentedControl
            ariaLabel="History to simulate over"
            value={String(params.windowSec)}
            onChange={(x) => onChange({ ...params, windowSec: Number(x) })}
            options={WINDOWS.map((w) => ({ value: w, label: `${Number(w) / 60} min` }))}
          />
        </div>
      </div>

      <div className={styles.presets}>
        <span>Fee presets:</span>
        {[
          { label: 'Standard taker', bps: DEFAULT_FEE_BPS[params.follower] },
          { label: 'Discounted', bps: 3 },
          { label: 'Zero fee', bps: 0 },
        ].map((p) => (
          <Button key={p.label} size="sm" onClick={() => setDraft((d) => ({ ...d, feeBpsPerSide: String(p.bps) }))}>
            {p.label} ({p.bps})
          </Button>
        ))}
      </div>

      {study.error && !s && <InlineAlert severity="error" title={describeError(study.error).title} detail={describeError(study.error).detail} />}
      {!s && study.loading && (
        <div aria-busy="true" style={{ display: 'grid', gap: 10 }}>
          <Skeleton width="50%" height={20} />
          <Skeleton width="80%" height={14} />
        </div>
      )}

      {s && v && (
        <div style={{ opacity: stale ? 0.55 : 1, transition: 'opacity 120ms' }}>
          <div className={`${styles.banner} ${bannerClass}`}>
            <div className={styles.bannerHead}>{v.headline}</div>
            <div className={styles.bannerDetail}>{v.detail}</div>
          </div>

          <div className={styles.kpis}>
            <Kpi label="Gross edge per trade" value={fmtBps(s.stats.meanGrossBps)} sub="After the spread, before fees" />
            <Kpi label="Round-trip fees" value={`${(2 * s.params.feeBpsPerSide).toFixed(1)} bps`} sub={`${s.params.feeBpsPerSide} bps on entry and on exit`} />
            <Kpi
              label="Net per trade"
              value={fmtBps(s.stats.meanNetBps)}
              tone={s.stats.meanNetBps === null ? undefined : s.stats.meanNetBps > 0 ? 'buy' : 'sell'}
              sub={`Total ${fmtBps(s.stats.totalNetBps)} over ${s.stats.traded} trades`}
            />
            <Kpi
              label="Break-even fee"
              value={s.stats.breakEvenFeeBpsPerSide === null ? '-' : `${s.stats.breakEvenFeeBpsPerSide.toFixed(2)} bps`}
              sub="Per side, for the average trade to pay"
            />
          </div>

          <p className={styles.facts}>
            <strong>{s.stats.detected}</strong> micro-trends on {exchangeLabel(s.params.leader)} in this history, <strong>{s.stats.traded}</strong> could be traded on{' '}
            {exchangeLabel(s.params.follower)}, <strong>{s.stats.caughtUp}</strong> had already moved there. Profitable before fees: <strong>{fmtPct(s.stats.winRateGross)}</strong>, after fees:{' '}
            <strong>{fmtPct(s.stats.winRateNet)}</strong>.{' '}
            {s.stats.medianResponseMs !== null && (
              <>
                {exchangeLabel(s.params.follower)} covers half of a move about <strong>{Math.round(s.stats.medianResponseMs)} ms</strong> after {exchangeLabel(s.params.leader)}.
              </>
            )}
          </p>

          {s.stats.traded > 0 ? (
            <div className={styles.charts}>
              <div>
                <div className={styles.chartTitle}>Edge by holding time</div>
                <p className={styles.chartCaption}>
                  Average gross result if the position is closed after this long. It appears once the follower has caught up and fades as the move is absorbed, which shows how long the head start lasts.
                </p>
                <LineChart
                  xs={s.decay.map((_, i) => i)}
                  xCategories={decayLabels}
                  series={[{ key: 'edge', label: 'Gross edge', color: 'var(--accent)', values: s.decay.map((d) => d.meanGrossBps) }]}
                  height={220}
                  endLabels={false}
                  dots
                  includeZero
                  yTickFormat={(x) => x.toFixed(1)}
                  valueFormat={fmtBps}
                  tooltipTitle={(_, i) => `Held ${decayLabels[i]} (${s.decay[i]?.n ?? 0} trades)`}
                  ariaLabel="Average gross edge by holding time"
                  stale={stale}
                />
              </div>
              <div>
                <div className={styles.chartTitle}>Result of each simulated trade, after fees</div>
                <p className={styles.chartCaption}>
                  How many trades ended at each result, in basis points. Everything left of zero lost money; the fee you set decides how far the whole picture shifts.
                </p>
                <BarChart
                  bars={s.histogram.map((b) => ({ from: b.fromBps, to: b.toBps, count: b.count }))}
                  height={220}
                  xFormat={(x) => `${x > 0 ? '+' : ''}${x}`}
                  tooltip={(b) => `${b.from > 0 ? '+' : ''}${b.from} to ${b.to > 0 ? '+' : ''}${b.to} bps: ${b.count} trade${b.count === 1 ? '' : 's'}`}
                  ariaLabel={`Distribution of net result per trade. ${s.stats.traded} trades, ${fmtPct(s.stats.winRateNet)} profitable after fees.`}
                />
              </div>
            </div>
          ) : (
            <p className={styles.facts}>
              Nothing to chart yet: no move in this history could be traded. Lower the move size, use a longer history, or wait for a more active market.
            </p>
          )}

          <div className={table.wrap}>
            <table className={table.table}>
              <caption className="sr-only">Most recent micro-trends and what following them would have done</caption>
              <thead>
                <tr>
                  <th scope="col">Time (UTC)</th>
                  <th scope="col">Leader move</th>
                  <th scope="col" className={table.n} title="How much of the move the follower had already made when you would have entered">
                    Follower already moved
                  </th>
                  <th scope="col">Outcome</th>
                  <th scope="col" className={table.n}>
                    Gross
                  </th>
                  <th scope="col" className={table.n}>
                    Net
                  </th>
                  <th scope="col" className={table.n} title="Time for the follower to cover half of the leader's move">
                    Follower response
                  </th>
                </tr>
              </thead>
              <tbody>
                {s.events.length === 0 ? (
                  <tr>
                    <td colSpan={7} className={table.empty}>
                      No micro-trends of this size yet. Lower the trigger or use a longer history.
                    </td>
                  </tr>
                ) : (
                  s.events.slice(0, 12).map((e) => (
                    <tr key={e.t}>
                      <td className={table.dim}>{clock(e.t)}</td>
                      <td>
                        <span className={styles.dirCell}>
                          {e.direction === 'up' ? <ArrowUpRight size={14} className={styles.dirUp} aria-hidden /> : <ArrowDownRight size={14} className={styles.dirDown} aria-hidden />}
                          <span className="num">{fmtBps(e.leaderMoveBps)}</span>
                        </span>
                      </td>
                      <td className={table.n}>{e.followerCaughtUpPct === null ? '-' : `${Math.round(e.followerCaughtUpPct)}%`}</td>
                      <td>
                        <Badge tone={OUTCOME[e.outcome].tone}>{OUTCOME[e.outcome].label}</Badge>
                      </td>
                      <td className={`${table.n} ${e.grossBps === null ? '' : e.grossBps > 0 ? 'buy' : 'sell'}`}>{e.grossBps === null ? '-' : fmtBps(e.grossBps)}</td>
                      <td className={`${table.n} ${e.netBps === null ? '' : e.netBps > 0 ? 'buy' : 'sell'}`}>{e.netBps === null ? '-' : fmtBps(e.netBps)}</td>
                      <td className={table.n}>{e.responseMs === null ? '-' : `${e.responseMs} ms`}</td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>

          <ul className={styles.notes}>
            {s.notes.map((n) => (
              <li key={n}>{n}</li>
            ))}
          </ul>
        </div>
      )}
    </Panel>
  );
}
