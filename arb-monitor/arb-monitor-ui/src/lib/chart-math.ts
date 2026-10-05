/* Small, dependency-free chart maths: scales, ticks, paths and colours. Pure, so it is tested. */

export interface NiceScale {
  min: number;
  max: number;
  ticks: number[];
}

const clean = (v: number) => parseFloat(v.toPrecision(12));

function buildScale(lo: number, hi: number, targetTicks: number): NiceScale {
  const raw = (hi - lo) / Math.max(1, targetTicks - 1);
  const mag = 10 ** Math.floor(Math.log10(raw));
  const r = raw / mag;
  const step = (r <= 1 ? 1 : r <= 2 ? 2 : r <= 2.5 ? 2.5 : r <= 5 ? 5 : 10) * mag;
  const niceMin = clean(Math.floor(lo / step) * step);
  const niceMax = clean(Math.ceil(hi / step) * step);
  const ticks: number[] = [];
  for (let v = niceMin; v <= niceMax + step / 1e6; v += step) ticks.push(clean(v));
  return { min: niceMin, max: niceMax, ticks };
}

/**
 * A domain rounded out to clean tick values (steps of 1, 2, 2.5 or 5 times a power of ten). It tries a
 * few nearby tick counts and keeps the tightest axis, so a chart does not waste a quarter of its height
 * on empty space just because the first step size happened to be too coarse.
 */
export function niceScale(min: number, max: number, targetTicks = 5, opts: { includeZero?: boolean } = {}): NiceScale {
  let lo = min;
  let hi = max;
  if (opts.includeZero) {
    lo = Math.min(lo, 0);
    hi = Math.max(hi, 0);
  }
  if (hi === lo) {
    const pad = lo === 0 ? 1 : Math.abs(lo) * 0.1;
    lo -= pad;
    hi += pad;
  }
  let best: NiceScale | null = null;
  let bestScore = Infinity;
  for (let t = Math.max(3, targetTicks - 2); t <= targetTicks + 3; t++) {
    const c = buildScale(lo, hi, t);
    const score = (c.max - c.min) / (hi - lo) + 0.04 * Math.abs(c.ticks.length - targetTicks);
    if (score < bestScore - 1e-9) {
      best = c;
      bestScore = score;
    }
  }
  return best as NiceScale;
}

export interface LinearScale {
  (x: number): number;
  invert(y: number): number;
}

export function scaleLinear(d0: number, d1: number, r0: number, r1: number): LinearScale {
  const span = d1 - d0;
  const f = ((x: number) => (span === 0 ? (r0 + r1) / 2 : r0 + ((x - d0) / span) * (r1 - r0))) as LinearScale;
  f.invert = (y: number) => (r1 === r0 ? d0 : d0 + ((y - r0) / (r1 - r0)) * span);
  return f;
}

/** [min, max] across several series, ignoring gaps. null when no series has a value. */
export function extentOf(series: Array<ReadonlyArray<number | null | undefined>>): [number, number] | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const s of series) {
    for (const v of s) {
      if (v === null || v === undefined || !Number.isFinite(v)) continue;
      if (v < lo) lo = v;
      if (v > hi) hi = v;
    }
  }
  return lo === Infinity ? null : [lo, hi];
}

const r2 = (v: number) => String(Math.round(v * 100) / 100);

/** An SVG path for a line with gaps: a missing value lifts the pen instead of being drawn through. */
export function linePath(
  xs: ReadonlyArray<number>,
  ys: ReadonlyArray<number | null | undefined>,
  sx: (x: number) => number,
  sy: (y: number) => number,
): string {
  let d = '';
  let pen = false;
  for (let i = 0; i < xs.length; i++) {
    const y = ys[i];
    if (y === null || y === undefined || !Number.isFinite(y)) {
      pen = false;
      continue;
    }
    d += `${pen ? 'L' : 'M'}${r2(sx(xs[i]))},${r2(sy(y))}`;
    pen = true;
  }
  return d;
}

/** Index of the value in a sorted list closest to x (ties go to the earlier one); -1 for an empty list. */
export function nearestIndex(xs: ReadonlyArray<number>, x: number): number {
  const n = xs.length;
  if (n === 0) return -1;
  let lo = 0;
  let hi = n - 1;
  while (lo < hi) {
    const mid = (lo + hi) >>> 1;
    if (xs[mid] < x) lo = mid + 1;
    else hi = mid;
  }
  if (lo > 0 && x - xs[lo - 1] <= xs[lo] - x) return lo - 1;
  return lo;
}

const hex = (h: string): [number, number, number] => [
  parseInt(h.slice(1, 3), 16),
  parseInt(h.slice(3, 5), 16),
  parseInt(h.slice(5, 7), 16),
];

export function lerpColor(a: string, b: string, t: number): string {
  const k = Math.max(0, Math.min(1, t));
  const [ar, ag, ab] = hex(a);
  const [br, bg, bb] = hex(b);
  const ch = (x: number, y: number) => Math.round(x + (y - x) * k).toString(16).padStart(2, '0');
  return `#${ch(ar, br)}${ch(ag, bg)}${ch(ab, bb)}`;
}

function luminance(h: string): number {
  const lin = (c: number) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  const [r, g, b] = hex(h);
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

/** Whether text on this fill should be dark or light, by whichever gives the higher contrast. */
export function textOn(bg: string): 'dark' | 'light' {
  const L = luminance(bg);
  const withLight = 1.05 / (L + 0.05);
  const withDark = (L + 0.05) / 0.056; // against the near-black ink #0b1220
  return withDark >= withLight ? 'dark' : 'light';
}
