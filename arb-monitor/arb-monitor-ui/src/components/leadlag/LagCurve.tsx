'use client';

import { useMemo, useState } from 'react';
import type { LeadLagOverview } from '@arb-monitor/shared-types';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtLagMs, pairSentence } from '../../lib/leadlag-format';
import { Panel, Select } from '../ui';
import { LineChart } from './LineChart';

/**
 * The evidence for one pair: how well the two venues' moves match as one is shifted in time.
 * A single tall peak well away from the noise is a reliable delay; a flat curve means there is none.
 */
export function LagCurve({ overview }: { overview: LeadLagOverview }) {
  const measurable = overview.pairs.filter((p) => p.curve.length > 0);
  const best = useMemo(
    () => [...measurable].sort((a, b) => (b.peakToNoise ?? 0) - (a.peakToNoise ?? 0))[0],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [overview.generatedAt],
  );
  const [chosen, setChosen] = useState<string | null>(null);
  const key = (p: { a: string; b: string }) => `${p.a}-${p.b}`;
  const pair = measurable.find((p) => key(p) === (chosen ?? (best ? key(best) : ''))) ?? best;

  return (
    <Panel
      title="Evidence for one pair"
      actions={
        measurable.length > 0 ? (
          <Select aria-label="Pair of venues" value={pair ? key(pair) : ''} onChange={(e) => setChosen(e.target.value)}>
            {measurable.map((p) => (
              <option key={key(p)} value={key(p)}>
                {exchangeLabel(p.a)} vs {exchangeLabel(p.b)}
              </option>
            ))}
          </Select>
        ) : undefined
      }
    >
      {!pair ? (
        <p className="faint">Waiting for at least two venues with data.</p>
      ) : (
        <>
          <p style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 4 }}>{pairSentence(pair)}.</p>
          <p style={{ color: 'var(--text-tertiary)', fontSize: 12, marginBottom: 12, maxWidth: 560 }}>
            How closely {exchangeLabel(pair.b)}&apos;s moves match {exchangeLabel(pair.a)}&apos;s when {exchangeLabel(pair.b)} is shifted in time. To the right of zero,{' '}
            {exchangeLabel(pair.a)} is ahead. A tall single peak is a reliable delay.
          </p>
          <LineChart
            xs={pair.curve.map((c) => c.lagMs)}
            series={[{ key: 'corr', label: 'Match', color: 'var(--accent)', values: pair.curve.map((c) => c.corr) }]}
            height={230}
            endLabels={false}
            area
            includeZero
            xTicks={[-2000, -1000, 0, 1000, 2000].filter((t) => pair.curve[0] && t >= pair.curve[0].lagMs && t <= pair.curve[pair.curve.length - 1].lagMs)}
            xTickFormat={(x) => (x === 0 ? '0' : `${x > 0 ? '+' : ''}${x} ms`)}
            yTickFormat={(v) => v.toFixed(1)}
            valueFormat={(v) => v.toFixed(3)}
            tooltipTitle={(x) => `${exchangeLabel(pair.b)} shifted by ${x > 0 ? '+' : ''}${x} ms`}
            vlines={[
              { x: 0, label: 'no shift' },
              ...(pair.lagMs !== null && pair.confidence !== 'none' ? [{ x: Math.round(pair.lagMs / 50) * 50, label: `peak ${fmtLagMs(pair.lagMs)}` }] : []),
            ]}
            ariaLabel={`Match between ${exchangeLabel(pair.a)} and ${exchangeLabel(pair.b)} by time shift`}
          />
        </>
      )}
    </Panel>
  );
}
