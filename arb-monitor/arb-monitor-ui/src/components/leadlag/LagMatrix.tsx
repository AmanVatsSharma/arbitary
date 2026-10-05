'use client';

import type { ExchangeType, LeadLagOverview } from '@arb-monitor/shared-types';
import { lerpColor, textOn } from '../../lib/chart-math';
import { EXCHANGE_ORDER, exchangeColor, exchangeLabel } from '../../lib/exchange-meta';
import { confidenceLabel, fmtLagMs, lagMatrix, pairSentence } from '../../lib/leadlag-format';
import { Badge, Panel } from '../ui';
import table from '../ui/table.module.css';
import styles from './matrix.module.css';

// A sequential single-hue ramp (the accent blue): near the surface for "barely ahead", brighter for "far ahead".
const RAMP_LOW = '#16294a';
const RAMP_HIGH = '#6da7ec';
const STEPS = 5;

const confTone = (c: string) => (c === 'high' || c === 'moderate' ? 'accent' : c === 'low' ? 'warn' : 'neutral');

function Swatch({ venue }: { venue: ExchangeType }) {
  return <span className={styles.swatch} style={{ background: exchangeColor(venue) }} aria-hidden />;
}

/** Who is ahead of whom, for every pair of venues. */
export function LagMatrix({ overview }: { overview: LeadLagOverview }) {
  const venues = EXCHANGE_ORDER as ExchangeType[];
  const cells = lagMatrix(venues, overview.pairs);
  const maxLag = Math.max(100, ...cells.map((c) => c.lagMs ?? 0));
  const cellAt = (r: ExchangeType, c: ExchangeType) => cells.find((x) => x.row === r && x.col === c);

  return (
    <Panel title="Who is ahead of whom">
      <p className={styles.caption}>
        Read across: the row venue&apos;s moves show up on the column venue this much later. Brighter means a longer head start.
      </p>
      <div className={table.wrap}>
        <table className={styles.matrix}>
          <thead>
            <tr>
              <th scope="col" className={styles.corner}>
                Ahead of
              </th>
              {venues.map((v) => (
                <th key={v} scope="col">
                  <span className={styles.head}>
                    <Swatch venue={v} />
                    {exchangeLabel(v)}
                  </span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {venues.map((row) => (
              <tr key={row}>
                <th scope="row">
                  <span className={styles.head}>
                    <Swatch venue={row} />
                    {exchangeLabel(row)}
                  </span>
                </th>
                {venues.map((col) => {
                  if (row === col) return <td key={col} className={styles.self} aria-hidden />;
                  const c = cellAt(row, col);
                  if (!c || c.kind === 'none') {
                    return (
                      <td key={col} className={styles.none} title={`No reliable timing relationship between ${exchangeLabel(row)} and ${exchangeLabel(col)}`}>
                        No signal
                      </td>
                    );
                  }
                  if (c.kind === 'together') {
                    return (
                      <td key={col} className={styles.together} title={`${exchangeLabel(row)} and ${exchangeLabel(col)} move together`}>
                        Same time
                      </td>
                    );
                  }
                  if (c.kind === 'behind') {
                    return <td key={col} className={styles.behind} aria-label={`${exchangeLabel(row)} is behind ${exchangeLabel(col)}`} />;
                  }
                  const t = Math.min(1, (c.lagMs ?? 0) / maxLag);
                  const bg = lerpColor(RAMP_LOW, RAMP_HIGH, t);
                  return (
                    <td
                      key={col}
                      className={styles.ahead}
                      style={{ background: bg, color: textOn(bg) === 'dark' ? '#0b1220' : '#e6e9ef' }}
                      title={`${exchangeLabel(row)} is ahead of ${exchangeLabel(col)} by about ${fmtLagMs(c.lagMs)} (${c.confidence} confidence)`}
                    >
                      {fmtLagMs(c.lagMs)}
                    </td>
                  );
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className={styles.legend} aria-hidden>
        <span>0 ms</span>
        {Array.from({ length: STEPS }, (_, i) => (
          <span key={i} className={styles.legendStep} style={{ background: lerpColor(RAMP_LOW, RAMP_HIGH, i / (STEPS - 1)) }} />
        ))}
        <span>{Math.round(maxLag)} ms</span>
      </div>
    </Panel>
  );
}

/** The numbers behind each pair: delay, how closely the moves match, how clear the peak is, and how much evidence there is. */
export function PairTable({ overview }: { overview: LeadLagOverview }) {
  const sorted = [...overview.pairs].sort((a, b) => Math.abs(b.lagMs ?? 0) - Math.abs(a.lagMs ?? 0));
  return (
    <Panel
      title="Evidence for every pair"
      flush
      footer="Match: how closely the two venues' moves agree at the best delay, and with no delay at all (a big gap between the two is what a real delay looks like). Signal: how many times the best delay stands above the background noise; about 5x or more is reliable. Moves: time steps in which at least one of the two venues moved."
    >
      <div className={table.wrap}>
        <table className={table.table}>
          <caption className="sr-only">Evidence for each pair of venues</caption>
          <thead>
            <tr>
              <th scope="col">Result</th>
              <th scope="col" className={table.n}>
                Match at delay / no delay
              </th>
              <th scope="col" className={table.n}>
                Signal vs noise
              </th>
              <th scope="col" className={table.n}>
                Moves
              </th>
              <th scope="col">Confidence</th>
            </tr>
          </thead>
          <tbody>
            {sorted.length === 0 ? (
              <tr>
                <td colSpan={5} className={table.empty}>
                  Waiting for at least two venues
                </td>
              </tr>
            ) : (
              sorted.map((p) => (
                <tr key={`${p.a}-${p.b}`}>
                  <td>
                    <span className={styles.head}>
                      <Swatch venue={p.a} />
                      <Swatch venue={p.b} />
                      {pairSentence(p)}
                    </span>
                  </td>
                  <td className={table.n}>
                    {p.peakCorr === null ? '-' : p.peakCorr.toFixed(2)} / {p.zeroLagCorr === null ? '-' : p.zeroLagCorr.toFixed(2)}
                  </td>
                  <td className={table.n}>{p.peakToNoise === null ? '-' : `${p.peakToNoise.toFixed(1)}x`}</td>
                  <td className={table.n}>{p.activeBins}</td>
                  <td>
                    <Badge tone={confTone(p.confidence)}>{confidenceLabel(p.confidence)}</Badge>
                  </td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </div>
    </Panel>
  );
}
