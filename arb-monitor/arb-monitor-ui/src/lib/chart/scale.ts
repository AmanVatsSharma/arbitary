/*
 * Price scales and axis ticks for the chart. Pure functions: pixels and prices in, pixels and prices out.
 * y grows downward, as on a canvas, so the highest price sits at `top`.
 */

const STEP_MULTIPLES = [1, 2, 2.5, 5, 10];

/** Removes binary-float noise (0.30000000000000004) without changing a value that is already clean. */
const tidy = (n: number): number => Number(n.toPrecision(12));

/** A round step (1, 2, 2.5 or 5 times a power of ten) that gives about `targetTicks` ticks across `range`. */
export function niceStep(range: number, targetTicks: number): number {
  const raw = range / Math.max(1, targetTicks);
  if (!(raw > 0) || !Number.isFinite(raw)) return 1;
  const magnitude = 10 ** Math.floor(Math.log10(raw));
  const pick = STEP_MULTIPLES.find((m) => m * magnitude >= raw - raw * 1e-12) ?? 10;
  return tidy(pick * magnitude);
}

/** Round values inside [min, max], ascending. One tick for a flat range, none for a bad one. */
export function niceTicks(min: number, max: number, targetTicks: number): number[] {
  if (!Number.isFinite(min) || !Number.isFinite(max) || max < min) return [];
  if (max === min) return [min];
  const step = niceStep(max - min, targetTicks);
  const first = Math.ceil(min / step - 1e-9);
  const out: number[] = [];
  for (let i = first; ; i++) {
    const v = tidy(i * step);
    if (v > max + step * 1e-9) break;
    out.push(v);
    if (out.length > 200) break; // a guard: a sane range never gets near this
  }
  return out;
}

export interface PriceScale {
  min: number;
  max: number;
  top: number;
  height: number;
  /** True when the scale is logarithmic (a request for one is ignored when the range reaches zero or below). */
  log: boolean;
  toY: (price: number) => number;
  toPrice: (y: number) => number;
}

/** Maps prices in [min, max] onto the vertical pixel range [top, top + height], linear or logarithmic. */
export function makePriceScale(o: { min: number; max: number; top: number; height: number; log: boolean }): PriceScale {
  let { min, max } = o;
  if (!(max > min)) {
    // A flat range has no height to map; widen it a little around its value so every call stays finite.
    const centre = Number.isFinite(min) ? min : 0;
    const pad = Math.abs(centre) * 0.005 || 1;
    min = centre - pad;
    max = centre + pad;
  }
  const log = o.log && min > 0;
  const { top, height } = o;
  if (log) {
    const lo = Math.log(min);
    const span = Math.log(max) - lo;
    return {
      min,
      max,
      top,
      height,
      log,
      toY: (p) => top + ((Math.log(max) - Math.log(Math.max(p, Number.MIN_VALUE))) / span) * height,
      toPrice: (y) => Math.exp(Math.log(max) - ((y - top) / height) * span),
    };
  }
  const span = max - min;
  return {
    min,
    max,
    top,
    height,
    log,
    toY: (p) => top + ((max - p) / span) * height,
    toPrice: (y) => max - ((y - top) / height) * span,
  };
}
