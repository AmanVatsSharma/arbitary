# ArbMonitor — Enterprise-Grade Ultra-Low-Latency Dashboard

## Goal
Transform the polling-based dashboard into a real-time trading terminal: Binance WebSocket → NestJS in-memory snapshot → SSE push → browser, with full resilience (reconnect/backoff/watchdog/error boundary), enterprise dark UI, and **zero new npm dependencies**.

## Architecture (after)

```
Binance WS (ticker 1s / depth 100ms / trades realtime)
      │  native Node WebSocket, auto-reconnect + watchdog + REST fallback
      ▼
NestJS MarketStreamService ──► in-memory snapshot (ms-fresh)
      │                                ▲
LatencyService (parallel probes,       │ heartbeat 5s
ring buffers, p50/p95) ────────────────┘
      ▼
SSE  GET /api/stream/market  (snapshot | latency | ticker | depth | trades | heartbeat)
      ▼
Next.js /api/stream/[...path] — streaming pass-through proxy (fixes existing 404 bug)
      ▼
EventSource → external store (rAF-batched) → useSyncExternalStore selectors → memoized components
```

## Phase 1 — Shared types (`shared-types/src/lib/shared-types.ts`)
- Add: `FeedStatus`, `MarketSnapshot`, `TickerStreamData`, `DepthStreamData`, `TradeStreamData`, `StreamEventMap`, `LatencyHistoryPoint`
- Extend `LatencySummary`: `p50LatencyMs`, `p95LatencyMs`, `jitterMs`, `uptimePct`, `currentLatencyMs`

## Phase 2 — Backend hardening (`apps/arb-monitor/src/app/`)
1. **`config.ts`** (new) — typed env config: `PORT`, `LATENCY_CHECK_INTERVAL_MS` (default 10s), `BINANCE_WS_URL`, `BINANCE_SYMBOL=BTCUSDT`, `MAX_SAMPLES=500`, thresholds
2. **`latency.service.ts`** (rewrite) — parallel `Promise.all` probes, per-exchange preallocated ring buffers, percentile/jitter/uptime stats, configurable cron interval, keep `getLatest`/`getSummary` + add `getHistory()`
3. **`latency.controller.ts`** — add `GET latency/history/:exchange`
4. **`market/market-stream.service.ts`** (new) — Binance combined-stream WS manager: snapshot state, rxjs Subjects, exponential backoff + jitter reconnect (cap 30s), 10s staleness watchdog, REST fallback via existing `BinanceService` when WS down ≥3 attempts, feed status exposure
5. **`stream/stream.controller.ts` + module** (new) — `@Sse('stream/market')` multicast observable; on-connect `snapshot`, then增量 events; 5s heartbeat; `GET stream/status`
6. **`health/health.controller.ts`** (new) — `GET /api/health`: feed status, exchange statuses, uptime, memory — k8s/ops ready
7. **`main.ts`** — enable CORS + shutdown hooks; **`app.module.ts`** — wire new modules
8. **Tests**: `latency.service.spec.ts` (parallel probes, ring buffer cap, percentile math, down-state), `market-stream.service.spec.ts` (mock WebSocket, snapshot shape, watchdog)

## Phase 3 — Frontend real-time layer (`apps/src/app/`)
1. **`api/stream/[...path]/route.ts`** (new) — SSE streaming proxy; **fix existing proxy bug** (`api/latency`, `api/binance` routes forward to `/api/...` on Nest, not stripped path)
2. **`lib/stream-store.ts`** (new) — ~80-line external store: applies events, rAF-batched notifications, selector API
3. **`hooks/useEventStream.ts`** (new) — robust EventSource: connection state machine (connecting/live/reconnecting/offline), exponential backoff + jitter, 15s stale watchdog, `navigator.onLine` awareness
4. **`hooks/useMarketStream.ts`** (new) — binds stream→store, typed selectors per component slice

## Phase 4 — Enterprise UI (dark trading terminal, CSS modules only)
- **`global.css`** — rewrite: design tokens (`--bg/panel/border/text/green/red/amber/accent`), reset, mono numerals
- **Components** (all memoized): `StatusBar` (connection pill + UTC clock + staleness), `Sparkline` (pure SVG), `LatencyCard` (sparkline, p50/p95, "FASTEST" crown), `TickerPanel` (price flash up/down, 8 metrics + spread), `OrderBook` (depth bars, cumulative, spread row), `TradeTape` (buy/sell colored, flash on new), `SummaryTable` (avg/p50/p95/jitter/uptime%), `ErrorBoundary`
- **`page.tsx`** — compose full terminal; **`binance/page.tsx`** — rewrite w/ same stream (removes inert Tailwind classes)
- **`apps-e2e/src/example.spec.ts`** — update to assert dashboard renders

## Phase 5 — Config & docs
- `.env.example` (PORT, LATENCY_BACKEND_URL, intervals, symbol)
- Update `CLAUDE.md` data-flow section

## Verification
1. `node --version` (needs ≥22 for native WebSocket) 
2. `npx nx build arb-monitor && npx nx build apps`
3. `npx nx test arb-monitor` — all unit tests green
4. Serve both, `curl -N localhost:3000/api/stream/market` — verify snapshot/heartbeat/ticker events flow
5. Playwright/browser check `localhost:4200` — LIVE status, streaming prices, order book, tape, reconnect on backend kill

## Notes
- Zero new dependencies (SSE via Nest `@Sse()`+rxjs; Node native WebSocket; native EventSource; SVG charts)
- REST endpoints stay for backward compat / SSR fallback
- Existing `/api` 404 proxy bug gets fixed as part of Phase 3.1