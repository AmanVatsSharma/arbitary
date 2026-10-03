export interface SparkPoint {
  t: number;
  /** NaN or Infinity marks an outage (no valid reading at that moment). */
  v: number;
}

export interface Spark {
  /** SVG path data, one per run of consecutive valid readings with at least two points. */
  segments: string[];
  /** Valid readings isolated between outages: too short to draw as a line. */
  dots: Array<{ x: number; y: number }>;
  /** x positions of outages. */
  outages: number[];
  /** The latest reading, or null when the latest moment was an outage. */
  last: { x: number; y: number } | null;
}

const PAD = 3;

/** Pure geometry for the sparkline; the component only renders what this returns. */
export function buildSpark(points: readonly SparkPoint[], width: number, height: number): Spark {
  const empty: Spark = { segments: [], dots: [], outages: [], last: null };
  if (points.length < 2) return empty;

  const finite = points.map((p) => p.v).filter((v) => Number.isFinite(v));
  let min = finite.length ? Math.min(...finite) : 0;
  let max = finite.length ? Math.max(...finite) : 1;
  if (min === max) {
    min -= 1;
    max += 1;
  }
  const stepX = width / (points.length - 1);
  const y = (v: number) => height - PAD - ((v - min) / (max - min)) * (height - PAD * 2);

  const segments: string[] = [];
  const dots: Array<{ x: number; y: number }> = [];
  const outages: number[] = [];
  let run: Array<{ x: number; y: number }> = [];

  const flush = () => {
    if (run.length >= 2) segments.push(run.map((p, i) => `${i === 0 ? 'M' : 'L'}${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' '));
    else if (run.length === 1) dots.push(run[0]);
    run = [];
  };

  points.forEach((p, i) => {
    const x = i * stepX;
    if (Number.isFinite(p.v)) {
      run.push({ x, y: y(p.v) });
    } else {
      flush();
      outages.push(x);
    }
  });
  flush();

  const lastPoint = points[points.length - 1];
  const last = Number.isFinite(lastPoint.v) ? { x: (points.length - 1) * stepX, y: y(lastPoint.v) } : null;
  return { segments, dots, outages, last };
}

/** Latency history marks a failed probe as -1; that is an outage, not a very fast reading. */
export function latencyToSpark(history: ReadonlyArray<{ t: number; ms: number }> | undefined): SparkPoint[] {
  return (history ?? []).map((p) => ({ t: p.t, v: p.ms < 0 ? NaN : p.ms }));
}
