'use client';

import { memo } from 'react';

export interface SparkPoint {
  t: number;
  v: number; // NaN/Infinity drawn at the top (outage sentinel)
}

interface Props {
  points: SparkPoint[];
  width?: number;
  height?: number;
  color?: string;
  /** Draw a dashed zero-line when 0 is inside the value domain. */
  zeroLine?: boolean;
}

/**
 * Dependency-free SVG sparkline with min/max domain scaling — used for both
 * latency history (outages pinned to the top) and the net-% chart (zero
 * baseline visible).
 */
function SparklineBase({
  points,
  width = 210,
  height = 34,
  color = 'var(--accent)',
  zeroLine = false,
}: Props) {
  if (points.length < 2) {
    return (
      <svg width={width} height={height} aria-hidden="true">
        <line
          x1={0}
          y1={height - 1}
          x2={width}
          y2={height - 1}
          stroke="var(--border)"
          strokeDasharray="3 3"
        />
      </svg>
    );
  }

  const raw = points.map((p) => p.v);
  const finite = raw.filter((v) => Number.isFinite(v));
  let min = finite.length ? Math.min(...finite) : 0;
  let max = finite.length ? Math.max(...finite) : 1;
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const stepX = width / (points.length - 1);

  const y = (v: number) =>
    Number.isFinite(v)
      ? height - 3 - ((v - min) / (max - min)) * (height - 6)
      : 2; // outage sentinel at the top

  const line = points
    .map((p, i) => `${i === 0 ? 'M' : 'L'}${(i * stepX).toFixed(1)},${y(p.v).toFixed(1)}`)
    .join(' ');

  const showZero = zeroLine && min < 0 && max > 0;
  const zeroY = y(0);

  return (
    <svg
      width={width}
      height={height}
      viewBox={`0 0 ${width} ${height}`}
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      {showZero && (
        <line
          x1={0}
          y1={zeroY}
          x2={width}
          y2={zeroY}
          stroke="var(--border-strong)"
          strokeDasharray="2 3"
        />
      )}
      <path d={`${line} L${width},${height} L0,${height} Z`} fill={color} opacity={0.09} />
      <path d={line} fill="none" stroke={color} strokeWidth={1.5} strokeLinejoin="round" />
      <circle cx={width - 1.5} cy={y(raw[raw.length - 1])} r={2} fill={color} />
    </svg>
  );
}

export const Sparkline = memo(SparklineBase);
