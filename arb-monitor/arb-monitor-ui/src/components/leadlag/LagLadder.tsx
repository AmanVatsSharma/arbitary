'use client';

import type { ExchangeType, Verdict } from '@arb-monitor/shared-types';
import { useElementWidth } from '../../hooks/useElementWidth';
import { niceScale, scaleLinear } from '../../lib/chart-math';
import { exchangeColor, exchangeLabel } from '../../lib/exchange-meta';
import { fmtLagMs } from '../../lib/leadlag-format';
import styles from './charts.module.css';

interface Mark {
  venues: ExchangeType[];
  lagMs: number;
  level: number;
}

const BLOCK = 34; // height of one stacked label (name + value)

/**
 * A time axis from "first" to "later": the leaders sit together at zero and each follower sits at how
 * far behind them it typically is. Every label sits above the axis (stacked on levels where they would
 * touch), and the tick labels sit below it, so nothing crosses anything.
 */
export function LagLadder({ verdict }: { verdict: Verdict }) {
  const [ref, width] = useElementWidth<HTMLDivElement>(480);
  const padX = 40;

  const raw: Array<{ venues: ExchangeType[]; lagMs: number }> = [
    { venues: verdict.leaders, lagMs: 0 },
    ...verdict.followers.map((f) => ({ venues: [f.venue], lagMs: f.lagMs })),
  ];
  const maxLag = Math.max(100, ...raw.map((d) => d.lagMs)) * 1.12;
  // Only as many ticks as fit side by side with their labels (about 80 px each).
  const wantTicks = Math.max(2, Math.min(6, Math.floor((width - padX * 2) / 80)));
  const ticks = niceScale(0, maxLag, wantTicks).ticks.filter((t) => t <= maxLag);
  const sx = scaleLinear(0, maxLag, padX, Math.max(padX + 40, width - padX));

  // Give each label the lowest level where it does not touch an earlier one.
  const marks: Mark[] = [];
  for (const d of raw) {
    let level = 0;
    while (marks.some((m) => m.level === level && Math.abs(sx(m.lagMs) - sx(d.lagMs)) < 92)) level++;
    marks.push({ ...d, level });
  }
  const levels = Math.max(1, ...marks.map((m) => m.level + 1));
  const axisY = 20 + levels * BLOCK;
  const height = axisY + 44;

  return (
    <div ref={ref}>
      <svg width={width} height={height} role="img" aria-label={`Lead ladder. ${verdict.headline}.`} style={{ display: 'block', overflow: 'visible' }}>
        <line className={styles.baseLine} x1={padX} x2={width - padX} y1={axisY} y2={axisY} />
        {ticks.map((t) => (
          <g key={t}>
            <line className={styles.baseLine} x1={sx(t)} x2={sx(t)} y1={axisY} y2={axisY + 5} />
            <text className={styles.tick} x={sx(t)} y={axisY + 19} textAnchor="middle">
              {t === 0 ? 'first' : `${t} ms`}
            </text>
          </g>
        ))}
        <text className={styles.axisTitle} x={width - padX} y={axisY + 38} textAnchor="end">
          later, as seen at this server
        </text>

        {marks.map((m) => {
          const x = sx(m.lagMs);
          const valueY = axisY - 20 - m.level * BLOCK;
          const nameY = valueY - 14;
          const names = m.venues.map(exchangeLabel);
          const label = names.length > 1 ? `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}` : names[0];
          // Keep the label inside the drawing even when its dot is near an edge (about 6.6 px per character).
          const half = (label.length * 6.6) / 2;
          const labelX = Math.min(Math.max(x, half + 2), width - half - 2);
          return (
            <g key={m.venues.join('-')}>
              <line x1={x} x2={x} y1={axisY - 7} y2={valueY + 6} stroke="var(--border-strong)" strokeWidth={1} />
              {m.venues.map((v, i) => (
                <circle
                  key={v}
                  cx={x + (i - (m.venues.length - 1) / 2) * 11}
                  cy={axisY}
                  r={6}
                  style={{ fill: exchangeColor(v) }}
                  stroke="var(--bg-surface)"
                  strokeWidth={2}
                />
              ))}
              <text x={labelX} y={nameY} textAnchor="middle" style={{ fill: 'var(--text-primary)', font: '600 12px var(--font-ui)' }}>
                {label}
              </text>
              <text x={labelX} y={valueY} textAnchor="middle" className={styles.tick}>
                {m.lagMs === 0 ? 'move first' : `+${fmtLagMs(m.lagMs)}`}
              </text>
            </g>
          );
        })}
      </svg>
    </div>
  );
}
