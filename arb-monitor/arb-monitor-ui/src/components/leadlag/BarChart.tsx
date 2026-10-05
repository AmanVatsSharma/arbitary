'use client';

import { useState } from 'react';
import { useElementWidth } from '../../hooks/useElementWidth';
import { niceScale, scaleLinear } from '../../lib/chart-math';
import styles from './charts.module.css';

export interface Bar {
  /** Lower edge of the bin, in the x unit. */
  from: number;
  to: number;
  count: number;
}

const M = { left: 40, top: 10, right: 8, bottom: 28 };

/** Marks: <= 24 px wide, 4 px rounded at the data end, square on the baseline, 2 px gaps between bars. */
function barPath(x: number, w: number, y: number, y0: number): string {
  const h = y0 - y;
  if (h <= 0) return '';
  const r = Math.min(4, h, w / 2);
  return `M${x},${y0}V${y + r}Q${x},${y} ${x + r},${y}H${x + w - r}Q${x + w},${y} ${x + w},${y + r}V${y0}Z`;
}

/**
 * A histogram. A value to the left of zero is a loss and to the right a gain, so the bars use the
 * app's loss/gain colours; the x axis labels and tooltip carry the meaning, never colour alone.
 */
export function BarChart({
  bars,
  height = 220,
  xFormat,
  tooltip,
  ariaLabel,
  zeroAt = 0,
}: {
  bars: Bar[];
  height?: number;
  xFormat: (v: number) => string;
  tooltip: (b: Bar) => string;
  ariaLabel: string;
  zeroAt?: number;
}) {
  const [ref, width] = useElementWidth<HTMLDivElement>(480);
  const [hover, setHover] = useState<number | null>(null);

  const plotW = Math.max(40, width - M.left - M.right);
  const plotH = Math.max(40, height - M.top - M.bottom);
  const maxCount = Math.max(1, ...bars.map((b) => b.count));
  const ys = niceScale(0, maxCount, 4, { includeZero: true });
  const sy = scaleLinear(ys.min, ys.max, M.top + plotH, M.top);
  const n = bars.length;
  const slot = n ? plotW / n : plotW;
  const bw = Math.min(24, Math.max(2, slot - 2));
  const every = Math.max(1, Math.ceil(n / 6));
  const x0 = bars.length ? bars[0].from : 0;
  const x1 = bars.length ? bars[bars.length - 1].to : 1;
  const zeroX = M.left + ((zeroAt - x0) / (x1 - x0 || 1)) * plotW;
  const showZero = zeroAt > x0 && zeroAt < x1;

  return (
    <div ref={ref} style={{ position: 'relative' }}>
      <svg width={width} height={height} role="img" aria-label={ariaLabel} style={{ display: 'block', overflow: 'visible' }}>
        {ys.ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 ? styles.baseLine : styles.gridLine} x1={M.left} x2={M.left + plotW} y1={sy(t)} y2={sy(t)} />
            <text className={styles.tick} x={M.left - 8} y={sy(t) + 4} textAnchor="end">
              {t}
            </text>
          </g>
        ))}
        {showZero && <line className={styles.vline} x1={zeroX} x2={zeroX} y1={M.top} y2={M.top + plotH} />}
        {bars.map((b, i) => {
          const cx = M.left + slot * i + slot / 2;
          const mid = (b.from + b.to) / 2;
          const color = mid < zeroAt ? 'var(--sell)' : 'var(--buy)';
          return (
            <g key={i}>
              <path d={barPath(cx - bw / 2, bw, sy(b.count), sy(0))} style={{ fill: color }} opacity={hover === null || hover === i ? 1 : 0.55} />
              {i % every === 0 && (
                <text className={styles.tick} x={M.left + slot * i} y={M.top + plotH + 17} textAnchor="middle">
                  {xFormat(b.from)}
                </text>
              )}
              <rect
                x={M.left + slot * i}
                y={M.top}
                width={slot}
                height={plotH}
                fill="transparent"
                onPointerEnter={() => setHover(i)}
                onPointerLeave={() => setHover(null)}
              >
                <title>{tooltip(b)}</title>
              </rect>
            </g>
          );
        })}
        {n === 0 && (
          <text className={styles.empty} x={M.left + plotW / 2} y={M.top + plotH / 2} textAnchor="middle">
            No simulated trades yet
          </text>
        )}
      </svg>
      {hover !== null && bars[hover] && (
        <div
          className={styles.tooltip}
          style={{
            left: Math.min(width - 190, Math.max(0, M.left + slot * hover + slot / 2 - 90)),
            top: Math.max(0, sy(bars[hover].count) - 56),
            minWidth: 0,
          }}
          role="status"
        >
          {tooltip(bars[hover])}
        </div>
      )}
    </div>
  );
}
