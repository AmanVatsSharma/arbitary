'use client';

import { useMemo, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { useElementWidth } from '../../hooks/useElementWidth';
import { extentOf, linePath, nearestIndex, niceScale, scaleLinear } from '../../lib/chart-math';
import styles from './charts.module.css';

export interface LineSeries {
  key: string;
  label: string;
  /** A CSS colour, normally a venue variable such as var(--ex-binance). */
  color: string;
  values: Array<number | null>;
}

export interface LineChartProps {
  xs: number[];
  series: LineSeries[];
  height?: number;
  xTicks?: number[];
  xTickFormat?: (x: number) => string;
  /** Category labels: x is then the index and ticks are the labels (for a handful of points). */
  xCategories?: string[];
  /** Fixed x range, so a live chart can run right up to "now" instead of to its last sample. */
  xDomain?: [number, number];
  yTickFormat?: (v: number) => string;
  valueFormat: (v: number) => string;
  tooltipTitle: (x: number, i: number) => string;
  includeZero?: boolean;
  /** Reference lines at an x position (a zero-lag line, a peak). */
  vlines?: Array<{ x: number; label?: string }>;
  /** Small triangles on the time axis, for events. */
  markers?: Array<{ x: number; direction: 'up' | 'down'; title: string }>;
  dots?: boolean;
  area?: boolean;
  endLabels?: boolean;
  /** Hold the previous render at reduced opacity while a refetch is in flight. */
  stale?: boolean;
  ariaLabel: string;
  emptyText?: string;
}

const M = { left: 56, top: 10, bottom: 26 };

export function LineChart(p: LineChartProps) {
  const [wrapRef, width] = useElementWidth<HTMLDivElement>(640);
  const [hidden, setHidden] = useState<Set<string>>(new Set());
  const [hover, setHover] = useState<number | null>(null);

  const height = p.height ?? 300;
  const endLabels = p.endLabels ?? true;
  const right = endLabels ? 84 : 16;
  const plotW = Math.max(40, width - M.left - right);
  const plotH = Math.max(40, height - M.top - M.bottom);

  const visible = p.series.filter((s) => !hidden.has(s.key));
  const categorical = !!p.xCategories;
  const xv = useMemo(() => (categorical ? p.xs.map((_, i) => i) : p.xs), [categorical, p.xs]);

  const ext = extentOf(visible.map((s) => s.values));
  const ys = useMemo(() => {
    if (!ext) return niceScale(0, 1, 5);
    const span = ext[1] - ext[0] || Math.abs(ext[0]) * 0.1 || 1;
    const pad = span * 0.08;
    return niceScale(ext[0] - pad, ext[1] + pad, 5, { includeZero: p.includeZero });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ext?.[0], ext?.[1], p.includeZero]);

  const x0 = p.xDomain ? p.xDomain[0] : xv.length ? xv[0] : 0;
  const x1 = p.xDomain ? p.xDomain[1] : xv.length ? xv[xv.length - 1] : 1;
  const sx = scaleLinear(x0, x1, M.left, M.left + plotW);
  const sy = scaleLinear(ys.min, ys.max, M.top + plotH, M.top);

  const xTicks = categorical ? xv : (p.xTicks ?? niceScale(x0, x1, 6).ticks.filter((t) => t >= x0 && t <= x1));
  const xTickFormat = categorical ? (x: number) => p.xCategories?.[x] ?? '' : (p.xTickFormat ?? String);

  const hasData = visible.some((s) => s.values.some((v) => v !== null));

  // End labels: sit at the last value; when they would collide, space them and draw a leader line.
  const ends = visible
    .map((s) => {
      let i = s.values.length - 1;
      while (i >= 0 && s.values[i] === null) i--;
      return i < 0 ? null : { s, i, y: sy(s.values[i] as number), ly: sy(s.values[i] as number) };
    })
    .filter((e): e is NonNullable<typeof e> => e !== null)
    .sort((a, b) => a.y - b.y);
  for (let k = 1; k < ends.length; k++) if (ends[k].ly - ends[k - 1].ly < 14) ends[k].ly = ends[k - 1].ly + 14;
  const overflow = ends.length ? ends[ends.length - 1].ly - (M.top + plotH) : 0;
  if (overflow > 0) for (const e of ends) e.ly -= overflow;

  const onMove = (e: PointerEvent<SVGRectElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    const x = sx.invert(M.left + (e.clientX - box.left));
    setHover(nearestIndex(xv, x));
  };
  const onKey = (e: KeyboardEvent) => {
    if (xv.length === 0) return;
    if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
      e.preventDefault();
      const cur = hover ?? xv.length - 1;
      setHover(Math.max(0, Math.min(xv.length - 1, cur + (e.key === 'ArrowRight' ? 1 : -1))));
    } else if (e.key === 'Escape') setHover(null);
  };

  const toggle = (key: string) =>
    setHidden((h) => {
      const n = new Set(h);
      if (n.has(key)) n.delete(key);
      else if (visible.length > 1) n.add(key); // never hide the last visible series
      return n;
    });

  const tip = hover !== null && hover < xv.length ? hover : null;
  const tipX = tip !== null ? sx(xv[tip]) : 0;
  const tipRows =
    tip === null
      ? []
      : visible
          .map((s) => ({ s, v: s.values[tip] }))
          .filter((r): r is { s: LineSeries; v: number } => r.v !== null && r.v !== undefined)
          .sort((a, b) => b.v - a.v);

  const lastValue = (s: LineSeries) => {
    for (let i = s.values.length - 1; i >= 0; i--) if (s.values[i] !== null) return s.values[i] as number;
    return null;
  };

  return (
    <div
      ref={wrapRef}
      className={`${styles.chart}${p.stale ? ` ${styles.dim}` : ''}`}
      tabIndex={0}
      role="group"
      aria-label={`${p.ariaLabel}. Use the left and right arrow keys to read values.`}
      onKeyDown={onKey}
      onBlur={() => setHover(null)}
    >
      {p.series.length > 1 && (
        <div className={styles.legend}>
          {p.series.map((s) => {
            const v = lastValue(s);
            return (
              <button
                key={s.key}
                type="button"
                className={styles.legendItem}
                aria-pressed={!hidden.has(s.key)}
                onClick={() => toggle(s.key)}
                title={hidden.has(s.key) ? `Show ${s.label}` : `Hide ${s.label}`}
              >
                <span className={styles.legendKey} style={{ borderColor: s.color }} aria-hidden />
                <span>{s.label}</span>
                {v !== null && <span className={styles.legendValue}>{p.valueFormat(v)}</span>}
              </button>
            );
          })}
        </div>
      )}

      <svg className={styles.svg} width={width} height={height} role="img" aria-label={p.ariaLabel}>
        {ys.ticks.map((t) => (
          <g key={t}>
            <line className={t === 0 && p.includeZero ? styles.baseLine : styles.gridLine} x1={M.left} x2={M.left + plotW} y1={sy(t)} y2={sy(t)} />
            <text className={styles.tick} x={M.left - 8} y={sy(t) + 4} textAnchor="end">
              {(p.yTickFormat ?? String)(t)}
            </text>
          </g>
        ))}
        {xTicks.map((t) => (
          <text key={t} className={styles.tick} x={sx(t)} y={M.top + plotH + 17} textAnchor="middle">
            {xTickFormat(t)}
          </text>
        ))}

        {[...(p.vlines ?? [])]
          .sort((a, b) => a.x - b.x)
          .map((v, i, all) => {
            // Labels of neighbouring lines go on opposite sides of their lines so they never collide.
            const left = all.length > 1 && i < all.length - 1 && i % 2 === 0;
            return (
              <g key={`${v.x}-${v.label ?? ''}`}>
                <line className={styles.vline} x1={sx(v.x)} x2={sx(v.x)} y1={M.top} y2={M.top + plotH} />
                {v.label && (
                  <text className={styles.vlineLabel} x={sx(v.x) + (left ? -5 : 5)} y={M.top + 11} textAnchor={left ? 'end' : 'start'}>
                    {v.label}
                  </text>
                )}
              </g>
            );
          })}

        {p.area && visible[0] && (
          <path
            d={`${linePath(xv, visible[0].values, sx, sy)}L${sx(xv[xv.length - 1])},${sy(Math.max(ys.min, 0))}L${sx(xv[0])},${sy(Math.max(ys.min, 0))}Z`}
            fill={visible[0].color}
            opacity={0.1}
          />
        )}

        {visible.map((s) => (
          <path
            key={s.key}
            d={linePath(xv, s.values, sx, sy)}
            fill="none"
            style={{ stroke: s.color }}
            strokeWidth={2}
            strokeLinejoin="round"
            strokeLinecap="round"
          />
        ))}

        {p.dots &&
          visible.map((s) =>
            s.values.map((v, i) =>
              v === null ? null : (
                <circle key={`${s.key}-${i}`} cx={sx(xv[i])} cy={sy(v)} r={4} style={{ fill: s.color }} stroke="var(--bg-surface)" strokeWidth={2} />
              ),
            ),
          )}

        {p.markers?.map((m, i) => (
          <polygon
            key={`${m.x}-${i}`}
            points={
              m.direction === 'up'
                ? `${sx(m.x) - 4},${M.top + plotH - 2} ${sx(m.x) + 4},${M.top + plotH - 2} ${sx(m.x)},${M.top + plotH - 9}`
                : `${sx(m.x) - 4},${M.top + plotH - 9} ${sx(m.x) + 4},${M.top + plotH - 9} ${sx(m.x)},${M.top + plotH - 2}`
            }
            style={{ fill: 'var(--text-secondary)' }}
          >
            <title>{m.title}</title>
          </polygon>
        ))}

        {endLabels &&
          ends.map((e) => (
            <g key={e.s.key}>
              <circle cx={sx(xv[e.i])} cy={e.y} r={4} style={{ fill: e.s.color }} stroke="var(--bg-surface)" strokeWidth={2} />
              {Math.abs(e.ly - e.y) > 2 && (
                <line x1={sx(xv[e.i]) + 5} y1={e.y} x2={M.left + plotW + 8} y2={e.ly} stroke="var(--border-strong)" strokeWidth={1} />
              )}
              <text className={styles.endLabel} x={M.left + plotW + 12} y={e.ly + 4}>
                {e.s.label}
              </text>
            </g>
          ))}

        {tip !== null && (
          <g>
            <line className={styles.crosshair} x1={tipX} x2={tipX} y1={M.top} y2={M.top + plotH} />
            {visible.map((s) => {
              const v = s.values[tip];
              return v === null || v === undefined ? null : (
                <circle key={s.key} cx={tipX} cy={sy(v)} r={4} style={{ fill: s.color }} stroke="var(--bg-surface)" strokeWidth={2} />
              );
            })}
          </g>
        )}

        {!hasData && (
          <text className={styles.empty} x={M.left + plotW / 2} y={M.top + plotH / 2} textAnchor="middle">
            {p.emptyText ?? 'Waiting for data'}
          </text>
        )}

        <rect
          x={M.left}
          y={M.top}
          width={plotW}
          height={plotH}
          fill="transparent"
          onPointerMove={onMove}
          onPointerLeave={() => setHover(null)}
        />
      </svg>

      {tip !== null && tipRows.length > 0 && (
        <div
          className={styles.tooltip}
          style={tipX > width * 0.58 ? { left: tipX - 14, top: M.top + 36, transform: 'translateX(-100%)' } : { left: tipX + 14, top: M.top + 36 }}
          role="status"
        >
          <div className={styles.tipTitle}>{p.tooltipTitle(xv[tip] === undefined ? 0 : p.xs[tip], tip)}</div>
          {tipRows.map(({ s, v }) => (
            <div key={s.key} className={styles.tipRow}>
              <span className={styles.tipKey} style={{ borderColor: s.color }} aria-hidden />
              <span className={styles.tipName}>{s.label}</span>
              <span className={styles.tipValue}>{p.valueFormat(v)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
