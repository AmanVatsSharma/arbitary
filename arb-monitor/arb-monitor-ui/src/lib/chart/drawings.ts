/*
 * Drawing tools: the model, the maths they need, hit-testing, and safe storage. Drawings are anchored to a TIME and a
 * PRICE (not to pixels or bar numbers), so they stay on the right candle when the chart is panned, zoomed or switched
 * to another timeframe. Pure: the component supplies a `project` function from anchors to pixels.
 */

export type DrawingKind = 'trend' | 'hline' | 'vline' | 'rect' | 'fib' | 'measure';
export type HitPart = 'a' | 'b' | 'body';

export const DRAWING_KINDS: readonly DrawingKind[] = ['trend', 'hline', 'vline', 'rect', 'fib', 'measure'];

export interface Anchor {
  /** Candle open time, ms. */
  t: number;
  p: number;
}

export interface Drawing {
  id: string;
  kind: DrawingKind;
  a: Anchor;
  /** The second point; the same as `a` for the one-click tools. */
  b: Anchor;
}

export const MAX_DRAWINGS = 100;
const HANDLE_RADIUS = 8;
const BODY_TOLERANCE = 6;

export const needsSecondPoint = (kind: DrawingKind): boolean => kind !== 'hline' && kind !== 'vline';

export const newDrawing = (kind: DrawingKind, id: string, a: Anchor, b: Anchor = a): Drawing => ({ id, kind, a: { ...a }, b: { ...b } });

// ------------------------------------------------------------------ maths

export const FIB_RATIOS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/** Retracement levels of a move from `a` to `b`: 0 is where the move ended, 1 is where it started. */
export function fibLevels(a: Anchor, b: Anchor): Array<{ ratio: number; price: number }> {
  return FIB_RATIOS.map((ratio) => ({ ratio, price: b.p + (a.p - b.p) * ratio }));
}

export interface Measurement {
  dPrice: number;
  dPct: number;
  bars: number;
  ms: number;
}

/** What the measure tool reports between two points: price change, percentage, bars and time. */
export function measure(a: Anchor, b: Anchor, intervalMs: number): Measurement {
  return {
    dPrice: b.p - a.p,
    dPct: a.p !== 0 ? ((b.p - a.p) / a.p) * 100 : 0,
    bars: Math.round((b.t - a.t) / intervalMs),
    ms: b.t - a.t,
  };
}

/** Distance from a point to a line segment (to the nearer end when the point is beyond it). */
export function distanceToSegment(px: number, py: number, x1: number, y1: number, x2: number, y2: number): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const len2 = dx * dx + dy * dy;
  if (len2 === 0) return Math.hypot(px - x1, py - y1);
  const t = Math.min(1, Math.max(0, ((px - x1) * dx + (py - y1) * dy) / len2));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

// ------------------------------------------------------------ hit testing

type Project = (a: Anchor) => { x: number; y: number };

/**
 * What is under the pointer: an end handle, the body, or nothing. Handles win over the body, so a line can be
 * resized even where its body is also in reach.
 */
export function hitDrawing(d: Drawing, px: number, py: number, project: Project, plot: { w: number; h: number }): { part: HitPart } | null {
  const a = project(d.a);
  const b = project(d.b);
  if (Math.hypot(px - a.x, py - a.y) <= HANDLE_RADIUS) return { part: 'a' };
  if (needsSecondPoint(d.kind) && Math.hypot(px - b.x, py - b.y) <= HANDLE_RADIUS) return { part: 'b' };

  const left = Math.min(a.x, b.x);
  const right = Math.max(a.x, b.x);
  const top = Math.min(a.y, b.y);
  const bottom = Math.max(a.y, b.y);
  let hit = false;
  switch (d.kind) {
    case 'trend':
      hit = distanceToSegment(px, py, a.x, a.y, b.x, b.y) <= BODY_TOLERANCE;
      break;
    case 'hline':
      hit = Math.abs(py - a.y) <= BODY_TOLERANCE && px >= 0 && px <= plot.w;
      break;
    case 'vline':
      hit = Math.abs(px - a.x) <= BODY_TOLERANCE && py >= 0 && py <= plot.h;
      break;
    case 'rect':
    case 'measure':
      hit = px >= left && px <= right && py >= top && py <= bottom;
      break;
    case 'fib':
      hit = px >= left - BODY_TOLERANCE && fibLevels(d.a, d.b).some((l) => Math.abs(py - project({ t: d.a.t, p: l.price }).y) <= BODY_TOLERANCE);
      break;
  }
  return hit ? { part: 'body' } : null;
}

// ----------------------------------------------------------------- editing

/** Both points moved by the same amount of time and price. Returns a new drawing. */
export const moveDrawing = (d: Drawing, dt: number, dp: number): Drawing => ({
  ...d,
  a: { t: d.a.t + dt, p: d.a.p + dp },
  b: { t: d.b.t + dt, p: d.b.p + dp },
});

/** One end moved to a new point. A one-click tool has a single point, so either handle moves it. */
export function moveHandle(d: Drawing, part: 'a' | 'b', anchor: Anchor): Drawing {
  if (!needsSecondPoint(d.kind)) return { ...d, a: { ...anchor }, b: { ...anchor } };
  return part === 'a' ? { ...d, a: { ...anchor } } : { ...d, b: { ...anchor } };
}

// ----------------------------------------------------------------- storage

export const drawingsStorageKey = (exchange: string, symbol: string): string => `arb.drawings.v1:${exchange}:${symbol}`;

export const serializeDrawings = (list: readonly Drawing[]): string => JSON.stringify(list.slice(0, MAX_DRAWINGS));

function anchor(v: unknown): Anchor | null {
  if (typeof v !== 'object' || v === null) return null;
  const { t, p } = v as Record<string, unknown>;
  return typeof t === 'number' && typeof p === 'number' && Number.isFinite(t) && Number.isFinite(p) && t > 0 && p > 0 ? { t, p } : null;
}

/** Reads what the browser held: anything unexpected is dropped, never repaired, and never throws. */
export function parseDrawings(raw: string | null): Drawing[] {
  if (!raw) return [];
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return [];
  }
  if (!Array.isArray(parsed)) return [];
  const out: Drawing[] = [];
  const seen = new Set<string>();
  for (const item of parsed) {
    if (out.length >= MAX_DRAWINGS) break;
    if (typeof item !== 'object' || item === null) continue;
    const { id, kind, a, b } = item as Record<string, unknown>;
    if (typeof id !== 'string' || id === '' || id.length > 64 || seen.has(id)) continue;
    if (!DRAWING_KINDS.includes(kind as DrawingKind)) continue;
    const pa = anchor(a);
    const pb = anchor(b) ?? (needsSecondPoint(kind as DrawingKind) ? null : pa);
    if (!pa || !pb) continue;
    seen.add(id);
    out.push({ id, kind: kind as DrawingKind, a: pa, b: pb });
  }
  return out;
}
