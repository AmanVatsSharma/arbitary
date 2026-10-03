'use client';

import { memo } from 'react';
import { buildSpark, type SparkPoint } from '../../lib/sparkline';

const W = 240;
const H = 40;

/** Dependency-free SVG sparkline: accent line, outages as full-height bars in the sell colour. */
function SparklineBase({ points, label }: { points: SparkPoint[]; label: string }) {
  const spark = buildSpark(points, W, H);
  return (
    <svg
      viewBox={`0 0 ${W} ${H}`}
      width="100%"
      height={H}
      preserveAspectRatio="none"
      role="img"
      aria-label={label}
      style={{ display: 'block' }}
    >
      {points.length < 2 && (
        <line x1={0} y1={H - 1} x2={W} y2={H - 1} stroke="var(--border)" strokeDasharray="3 3" vectorEffect="non-scaling-stroke" />
      )}
      {spark.outages.map((x) => (
        <line key={x} x1={x} y1={0} x2={x} y2={H} stroke="var(--sell)" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
      ))}
      {spark.segments.map((d) => (
        <path
          key={d}
          d={d}
          fill="none"
          stroke="var(--accent)"
          strokeWidth={1.5}
          strokeLinejoin="round"
          vectorEffect="non-scaling-stroke"
        />
      ))}
      {spark.dots.map((p) => (
        <circle key={`${p.x}`} cx={p.x} cy={p.y} r={1.5} fill="var(--accent)" />
      ))}
      {spark.last && <circle cx={spark.last.x} cy={spark.last.y} r={2} fill="var(--accent)" />}
    </svg>
  );
}

export const Sparkline = memo(SparklineBase);
