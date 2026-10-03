import { useSyncExternalStore } from 'react';
import type {
  ArbOpportunity,
  ExchangeQuote,
  FeedInfo,
  LatencyHistoryPoint,
  LatencyMetric,
  LatencySummary,
  NetPctSample,
  OpportunityEvent,
  RouteStat,
  StreamEventMap,
  StreamEventName,
} from '@arb-monitor/shared-types';

export type ConnectionStatus = 'connecting' | 'live' | 'reconnecting' | 'offline';

export interface ConnectionState {
  status: ConnectionStatus;
  /** Epoch ms of the last received SSE event (any type, incl. heartbeat). */
  lastEventAt: number | null;
  reconnectAttempts: number;
}

export interface DashboardState {
  connection: ConnectionState;
  serverTime: string | null;
  feed: FeedInfo | null;
  quotes: ExchangeQuote[];
  opportunities: ArbOpportunity[];
  arbBaseSymbol: string | null;
  series: NetPctSample[];
  events: OpportunityEvent[];
  routeStats: RouteStat[];
  latencyLatest: LatencyMetric[];
  latencySummary: LatencySummary[];
  latencyHistory: Record<string, LatencyHistoryPoint[]>;
}

const INITIAL_STATE: DashboardState = {
  connection: { status: 'connecting', lastEventAt: null, reconnectAttempts: 0 },
  serverTime: null,
  feed: null,
  quotes: [],
  opportunities: [],
  arbBaseSymbol: null,
  series: [],
  events: [],
  routeStats: [],
  latencyLatest: [],
  latencySummary: [],
  latencyHistory: {},
};

/**
 * Minimal external store consumed via `useSyncExternalStore`.
 *
 * SSE events mutate state immediately but subscriber notifications are
 * coalesced into a single timer pass (~16ms) — a burst of quote updates
 * produces one render, not dozens. Selectors return stable state slices so
 * only components whose data changed re-render.
 */
class DashboardStore {
  private state: DashboardState = INITIAL_STATE;
  private readonly listeners = new Set<() => void>();
  private notifyScheduled = false;

  getState = (): DashboardState => this.state;

  subscribe = (listener: () => void): (() => void) => {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  };

  private scheduleNotify(): void {
    if (this.notifyScheduled) return;
    this.notifyScheduled = true;
    // Micro-batch: events landing within one ~16ms window produce a single
    // notification pass. A timer (not rAF) is deliberate — rAF is paused in
    // background/occluded windows, which would freeze the dashboard; timers
    // keep running (throttled to ~1Hz in hidden tabs, instant when visible).
    setTimeout(() => {
      this.notifyScheduled = false;
      for (const listener of this.listeners) listener();
    }, 16);
  }

  setConnection(patch: Partial<ConnectionState>): void {
    this.state = {
      ...this.state,
      connection: { ...this.state.connection, ...patch },
    };
    this.scheduleNotify();
  }

  applyEvent(name: StreamEventName, data: StreamEventMap[StreamEventName]): void {
    const s = this.state;
    switch (name) {
      case 'snapshot': {
        const snap = data as StreamEventMap['snapshot'];
        this.state = {
          ...s,
          serverTime: snap.serverTime,
          feed: snap.feed,
          quotes: snap.quotes.quotes,
          opportunities: snap.quotes.opportunities,
          arbBaseSymbol: snap.quotes.baseSymbol,
          series: snap.quotes.series,
          events: snap.quotes.events,
          routeStats: snap.quotes.routeStats,
          latencyLatest: snap.latency.latest,
          latencySummary: snap.latency.summary,
          latencyHistory: snap.latency.history,
        };
        break;
      }
      case 'quotes': {
        const payload = data as StreamEventMap['quotes'];
        this.state = {
          ...s,
          quotes: payload.quotes,
          opportunities: payload.opportunities,
          arbBaseSymbol: payload.baseSymbol,
          series: payload.series,
          events: payload.events,
          routeStats: payload.routeStats,
        };
        break;
      }
      case 'latency': {
        const payload = data as StreamEventMap['latency'];
        this.state = {
          ...s,
          latencyLatest: payload.latest,
          latencySummary: payload.summary,
          latencyHistory: payload.history,
        };
        break;
      }
      case 'heartbeat': {
        const hb = data as StreamEventMap['heartbeat'];
        this.state = { ...s, serverTime: hb.serverTime, feed: hb.feed };
        break;
      }
    }
    this.scheduleNotify();
  }

  reset(): void {
    this.state = { ...INITIAL_STATE };
    this.scheduleNotify();
  }
}

export const dashboardStore = new DashboardStore();

/**
 * Subscribe to a stable slice of dashboard state. The selector must return
 * a state slice (not a freshly-built object) so `Object.is` comparison in
 * `useSyncExternalStore` stays correct.
 */
export function useDashboardState<T>(selector: (s: DashboardState) => T): T {
  return useSyncExternalStore(
    dashboardStore.subscribe,
    () => selector(dashboardStore.getState()),
    () => selector(INITIAL_STATE),
  );
}
