import type { ExchangeType } from '@arb-monitor/shared-types';
import { EMPTY_SERIES, Tick, TickSeries, VENUES } from './tick';

/** One venue's ring buffer, stored as parallel typed arrays so a long history stays small. */
class Ring {
  private readonly t: Float64Array;
  private readonly bid: Float64Array;
  private readonly ask: Float64Array;
  private start = 0;
  private size = 0;

  constructor(readonly capacity: number) {
    this.t = new Float64Array(capacity);
    this.bid = new Float64Array(capacity);
    this.ask = new Float64Array(capacity);
  }

  get length(): number {
    return this.size;
  }

  private phys(i: number): number {
    return (this.start + i) % this.capacity;
  }

  at(i: number): { t: number; bid: number; ask: number } {
    const p = this.phys(i);
    return { t: this.t[p], bid: this.bid[p], ask: this.ask[p] };
  }

  push(t: number, bid: number, ask: number): void {
    if (this.size < this.capacity) {
      const p = this.phys(this.size);
      this.t[p] = t;
      this.bid[p] = bid;
      this.ask[p] = ask;
      this.size++;
    } else {
      // Full: overwrite the oldest slot and advance the start.
      this.t[this.start] = t;
      this.bid[this.start] = bid;
      this.ask[this.start] = ask;
      this.start = (this.start + 1) % this.capacity;
    }
  }

  /** Logical index of the first tick with time >= x (== length when there is none). */
  lowerBound(x: number): number {
    let lo = 0;
    let hi = this.size;
    while (lo < hi) {
      const mid = (lo + hi) >>> 1;
      if (this.t[this.phys(mid)] < x) lo = mid + 1;
      else hi = mid;
    }
    return lo;
  }

  slice(from: number, to: number): TickSeries {
    const n = Math.max(0, to - from);
    const out: TickSeries = { t: new Float64Array(n), bid: new Float64Array(n), ask: new Float64Array(n) };
    for (let i = 0; i < n; i++) {
      const p = this.phys(from + i);
      out.t[i] = this.t[p];
      out.bid[i] = this.bid[p];
      out.ask[i] = this.ask[p];
    }
    return out;
  }
}

/**
 * Rolling per-venue history of best bid/ask changes.
 *
 * Only PRICE changes are stored (a size-only update tells us nothing about timing), and each
 * venue keeps a fixed amount of memory regardless of uptime.
 */
export class TickStore {
  private readonly rings = new Map<ExchangeType, Ring>();

  constructor(private readonly capacityPerVenue = 400_000) {
    for (const v of VENUES) this.rings.set(v, new Ring(capacityPerVenue));
  }

  private ring(v: ExchangeType): Ring {
    let r = this.rings.get(v);
    if (!r) {
      r = new Ring(this.capacityPerVenue);
      this.rings.set(v, r);
    }
    return r;
  }

  /** Stores the tick if it is usable and changes the price. Returns whether it was stored. */
  push(tick: Tick): boolean {
    const { venue, t, bid, ask } = tick;
    if (![t, bid, ask].every(Number.isFinite) || bid <= 0 || ask <= 0 || bid > ask) return false;
    const ring = this.ring(venue);
    if (ring.length > 0) {
      const last = ring.at(ring.length - 1);
      if (t < last.t) return false;
      if (last.bid === bid && last.ask === ask) return false;
    }
    ring.push(t, bid, ask);
    return true;
  }

  count(venue: ExchangeType): number {
    return this.ring(venue).length;
  }

  latest(venue: ExchangeType): Tick | null {
    const r = this.ring(venue);
    if (r.length === 0) return null;
    const x = r.at(r.length - 1);
    return { venue, ...x };
  }

  /** Number of stored ticks with time >= sinceMs (no copying). */
  countSince(venue: ExchangeType, sinceMs: number): number {
    const r = this.ring(venue);
    return r.length - r.lowerBound(sinceMs);
  }

  oldestT(venue: ExchangeType): number | null {
    const r = this.ring(venue);
    return r.length === 0 ? null : r.at(0).t;
  }

  /**
   * Ticks with time >= sinceMs, preceded by the one tick before it (the quote in force at
   * sinceMs), so carrying the last value forward starts correctly at the window edge.
   */
  since(venue: ExchangeType, sinceMs: number): TickSeries {
    const r = this.ring(venue);
    if (r.length === 0) return EMPTY_SERIES;
    const i0 = r.lowerBound(sinceMs);
    return r.slice(Math.max(0, i0 - 1), r.length);
  }
}
