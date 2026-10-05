'use client';

import { useMemo, useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { useChartSeries } from '../../hooks/useLeadLag';
import { describeError } from '../../lib/error-messages';
import { EXCHANGE_ORDER, exchangeColor, exchangeLabel } from '../../lib/exchange-meta';
import { fmtBps } from '../../lib/leadlag-format';
import { InlineAlert, Panel, SegmentedControl } from '../ui';
import { LineChart, type LineSeries } from './LineChart';
import { SeriesTable } from './SeriesTable';

type Mode = 'moves' | 'level' | 'deviation' | 'spread';

const MODES: Array<{ value: Mode; label: string }> = [
  { value: 'moves', label: 'Moves' },
  { value: 'level', label: 'Price level' },
  { value: 'deviation', label: 'Gap to average' },
  { value: 'spread', label: 'Spread' },
];

const CAPTION: Record<Mode, string> = {
  moves: "How far each venue's price has moved since the start of this view, in basis points (1 bp = 0.01%). Every line starts at zero, so what you see is the trend itself: when one line turns first and the others follow, that is the lead-lag.",
  level: 'Mid price of each venue, in basis points from one common starting level. A gap between lines is a real price difference between venues, not a trend.',
  deviation: "Each venue's mid price versus the average of the venues at the same instant. The venue that moves first pulls away from the average, then the others catch up.",
  spread: "Each venue's own bid-ask spread in basis points: the cost of crossing the book. It is what an aggressive trade pays on entry and again on exit.",
};

export interface EventMarker {
  /** Epoch ms. */
  t: number;
  direction: 'up' | 'down';
  title: string;
}

const clock = (ms: number) => new Date(ms).toISOString().slice(11, 23);

/** Prices of all venues on one chart: the micro-trends side by side. */
export function PriceChartPanel({
  title,
  windowSec,
  points,
  intervalMs,
  height = 300,
  markers,
  defaultMode = 'moves',
  markerCaption,
}: {
  title: string;
  windowSec: number;
  points: number;
  intervalMs: number;
  height?: number;
  markers?: EventMarker[];
  defaultMode?: Mode;
  /** One line explaining the event triangles, shown when markers are present. */
  markerCaption?: string;
}) {
  const res = useChartSeries(windowSec, points, intervalMs);
  const [mode, setMode] = useState<Mode>(defaultMode);
  const [view, setView] = useState<'chart' | 'table'>('chart');
  const data = res.data;
  const settled = data?.windowSec === windowSec;

  const built = useMemo(() => {
    if (!data) return null;
    const end = data.generatedAt;
    const xs = data.t.map((t) => (t - end) / 1000);
    const fromOwnStart = (vals: Array<number | null>) => {
      const first = vals.find((x) => x !== null);
      return first === undefined || first === null ? vals : vals.map((x) => (x === null ? null : x - first));
    };
    const series: LineSeries[] = EXCHANGE_ORDER.filter((v) => data.venues[v]).map((v) => {
      const d = data.venues[v as ExchangeType]!;
      const values =
        mode === 'moves' ? fromOwnStart(d.rebasedBps) : mode === 'level' ? d.rebasedBps : mode === 'deviation' ? d.deviationBps : d.spreadBps;
      return { key: v, label: exchangeLabel(v), color: exchangeColor(v), values };
    });
    return { xs, series, end, t: data.t };
  }, [data, mode]);

  const valueFormat = mode === 'spread' ? (v: number) => `${v.toFixed(3)} bps` : fmtBps;
  const xTickFormat = (x: number) => (x === 0 ? 'now' : windowSec >= 120 ? `${Math.round((x / 60) * 10) / 10} min` : `${Math.round(x)} s`);

  const chartMarkers = useMemo(() => {
    if (!built || !markers) return undefined;
    return markers
      .map((m) => ({ x: (m.t - built.end) / 1000, direction: m.direction, title: m.title }))
      .filter((m) => m.x >= -windowSec && m.x <= 0);
  }, [built, markers, windowSec]);

  return (
    <Panel
      title={title}
      actions={
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <SegmentedControl ariaLabel="What to plot" value={mode} onChange={setMode} options={MODES} />
          <SegmentedControl
            ariaLabel="Chart or table"
            value={view}
            onChange={setView}
            options={[
              { value: 'chart', label: 'Chart' },
              { value: 'table', label: 'Table' },
            ]}
          />
        </div>
      }
    >
      <p style={{ color: 'var(--text-tertiary)', fontSize: 12, marginBottom: 12, maxWidth: 780 }}>
        {CAPTION[mode]}
        {chartMarkers && chartMarkers.length > 0 && markerCaption ? ` ${markerCaption}` : ''}
      </p>
      {res.error && !data && <InlineAlert severity="error" title={describeError(res.error).title} detail={describeError(res.error).detail} />}
      {built && view === 'chart' && (
        <LineChart
          xs={built.xs}
          series={built.series}
          height={height}
          xDomain={[-windowSec, 0]}
          xTickFormat={xTickFormat}
          valueFormat={valueFormat}
          tooltipTitle={(x, i) => `${clock(built.t[i])} UTC  |  ${x === 0 ? 'now' : `${(-x).toFixed(1)} s ago`}`}
          markers={chartMarkers}
          includeZero={mode === 'moves' || mode === 'deviation'}
          stale={!settled}
          ariaLabel={`${title}. ${CAPTION[mode]}`}
          emptyText="Waiting for the first quotes from the venues"
        />
      )}
      {built && view === 'table' && (
        <SeriesTable
          firstColumn="Time (UTC)"
          xLabels={built.t.map(clock)}
          series={built.series}
          valueFormat={valueFormat}
        />
      )}
    </Panel>
  );
}
