# Instruments for every symbol, and a chart beside the ticket: implementation plan

> **For agentic workers:** use superpowers:executing-plans (or subagent-driven-development) to run this task by task. Steps use checkbox (`- [ ]`) syntax. **Git profile: conservative.** Nothing is committed or pushed unless the owner asks; every "Checkpoint" step is `git status` plus the test run, not a commit. Track progress in bead `arb-monitor-3s7` (`bd`), not in markdown todos.

**Goal:** the client can search and trade any USDT spot symbol on Binance, OKX, KuCoin and MEXC through the existing guarded path, see and cancel those orders, and watch a TradingView chart beside the ticket.

**Architecture:** a new read-only `instruments` module keeps a catalog and a bulk-ticker price table per exchange (REST, no sockets). `GuardrailService` falls back to it for any symbol the live feeds do not track, and applies new thin-market rules. The venue read paths take a symbol. The UI gains a `SymbolPicker`, a Market-page browser and a TradingView panel. Spec: `docs/superpowers/specs/2026-10-10-instruments-and-charts-design.md`.

**Tech Stack:** NestJS (non-strict TS, plain `tsc`), Jest via `jest.backend.config.js`, `pg`, Next.js 15 / React 19 (strict TS 5.9), CSS modules, no new npm dependencies.

**Conventions to follow (from CLAUDE.md):** run backend commands from `arb-monitor/`, UI commands from `arb-monitor/arb-monitor-ui/` (`npm run typecheck`, not root `tsc`); UI pure-logic specs live in `arb-monitor-ui/src/lib/` and use **relative imports only**; no emoji, arrows or pictographs in any source file (`lib/no-emoji.spec.ts` enforces it); money through `fmtMoney`/`fmtFixed`; icons only through `components/ui/icons.ts`; `=== false` instead of `!` for narrowing `Parsed<T>` in backend code; test doubles live only in `*.spec.ts`; no test sends a real order. Baseline to keep green: 70 suites, 771 tests.

---

## File structure

**Create (backend, `arb-monitor/src/app/instruments/`):**
- `types.ts` - `CatalogEntry`, `PriceRow`, `InstrumentSource`, `spreadBps`.
- `parsers.ts` - eight pure parsers (catalog + prices + volumes per exchange). One responsibility: turn an exchange response into rows.
- `parsers.spec.ts`, `__fixtures__/*.json` - real captured responses (trimmed), OKX hand-built and labelled.
- `sources.ts` - `createSources(fetchFn)`: the URLs, timeouts and parser wiring for the four exchanges.
- `sources.spec.ts`.
- `instruments.service.ts` - the store, the schedules, and the lookup API the rest of the app uses.
- `instruments.service.spec.ts`.
- `query.ts`, `query.spec.ts` - validation of the HTTP query.
- `instruments.controller.ts`, `instruments.module.ts`.

**Modify (backend):** `shared-types/src/lib/shared-types.ts` (+ `index.ts` export if needed), `src/app/config.ts`, `src/app/app.module.ts`, `src/app/settings/limits.ts` (+ spec), `src/app/execution/guardrail.ts` (+ spec), `guardrail.service.ts` (+ spec), `execution.module.ts`, `execution.service.ts`, `execution.controller.ts`, `src/app/trades/trades.controller.ts`, `src/app/database/database.service.ts`, `venues/venue.ts`, `binance-execution.strategy.ts`, `venues/{mexc,kucoin,okx}/*-venue.ts` (+ their specs).

**Create (UI, `arb-monitor-ui/src/`):** `lib/instruments.ts` (+ spec), `lib/tradingview-symbol.ts` (+ spec), `lib/watchlist.ts` (+ spec), `hooks/useInstruments.ts`, `hooks/useInstrument.ts`, `components/symbols/SymbolPicker.tsx` (+ `symbols.module.css`), `components/market/InstrumentBrowser.tsx`, `components/trade/TradingViewChart.tsx`.

**Modify (UI):** `lib/backend-proxy.ts` (+ spec), `app/api/instruments/[...path]/route.ts` (create, copy of the analytics route), `lib/order-math.ts` (+ spec), `lib/limits-form.ts` (+ spec), `components/settings/OrderLimits.tsx`, `components/trade/OrderTicket.tsx`, `PairTicket.tsx`, `OpenOrders.tsx`, `app/trade/page.tsx`, `app/market/page.tsx`, `trade.module.css`, `dev/fixture-backend.mjs`.

---

## Task 1: Shared types and instrument primitives

**Files:** modify `shared-types/src/lib/shared-types.ts`; create `src/app/instruments/types.ts`, `src/app/instruments/types.spec.ts`.

- [ ] **Step 1: Failing test** `types.spec.ts`: `spreadBps(100, 100.1)` is about `9.995` (mid-based: `(ask-bid)/mid*10000`); `spreadBps(0, 1)` and `spreadBps(2, 1)` (crossed) and `spreadBps(NaN, 1)` return `null`.
- [ ] **Step 2:** `npx jest -c jest.backend.config.js src/app/instruments/types.spec.ts` fails (module missing).
- [ ] **Step 3: Implement.** In shared-types add:

```ts
export interface InstrumentInfo {
  exchange: ExchangeType;
  /** The app's own form, for example ETHUSDT. */
  symbol: string;
  base: string;
  quote: 'USDT';
  bid: number | null;
  ask: number | null;
  spreadBps: number | null;
  /** 24h traded value in USDT, null until the first volume refresh. */
  volume24hUsd: number | null;
  /** Milliseconds since the price was received, null when there is none. */
  ageMs: number | null;
}
export interface InstrumentFeedStatus {
  exchange: ExchangeType;
  catalogSize: number;
  lastCatalogAt: string | null;
  lastPriceAt: string | null;
  lastError: string | null;
}
```

In `types.ts`:

```ts
import type { ExchangeType } from '@arb-monitor/shared-types';

export interface CatalogEntry { symbol: string; base: string }
export interface PriceRow { symbol: string; bid: number; ask: number; volume24hUsd?: number }

export interface InstrumentSource {
  readonly exchange: ExchangeType;
  fetchCatalog(): Promise<CatalogEntry[]>;
  fetchPrices(): Promise<PriceRow[]>;
  /** Only where the price call has no volume (Binance, MEXC). */
  fetchVolumes?(): Promise<Map<string, number>>;
}

export function spreadBps(bid: number, ask: number): number | null {
  if (![bid, ask].every((n) => Number.isFinite(n) && n > 0) || ask < bid) return null;
  return ((ask - bid) / ((ask + bid) / 2)) * 10_000;
}
```

- [ ] **Step 4:** rebuild shared-types (command in CLAUDE.md Build & Test), rerun the spec: passes.
- [ ] **Step 5: Checkpoint:** `git status`.

## Task 2: Parsers against real responses

**Files:** create `__fixtures__/` (binance-exchangeinfo, binance-book, binance-24h, mexc-exchangeinfo, mexc-book, mexc-24h, kucoin-symbols, kucoin-all, okx-instruments, okx-tickers), `parsers.ts`, `parsers.spec.ts`.

- [ ] **Step 1: Fixtures.** From `/tmp/inst/*.json` (captured 2026-10-10) write trimmed copies with a small node script: keep the first 3 USDT symbols plus `ETHUSDT`, one non-USDT symbol, one non-trading symbol, and one row with a missing/zero price per file. Add `OKX_FIXTURE_NOTE` in the spec: the OKX files are hand-built from CCXT's parser (`bidPx`, `askPx`, `volCcy24h`, `instId` `ETH-USDT`, `state` `live`) because okx.com was unreachable.
- [ ] **Step 2: Failing tests** (`parsers.spec.ts`), one `describe` per exchange, asserting on the fixture:
  - catalog keeps only USDT-quoted, trading, spot-allowed symbols and returns `{symbol: 'ETHUSDT', base: 'ETH'}`; drops other quotes and halted ones;
  - prices parse strings to numbers, drop rows with zero, missing or non-numeric bid or ask, drop crossed books;
  - KuCoin and OKX map `ETH-USDT` to `ETHUSDT`; KuCoin `volValue` and OKX `volCcy24h` become `volume24hUsd`;
  - Binance and MEXC volume parsers return `Map<symbol, quoteVolume>` for USDT symbols only;
  - every parser returns `[]` or an empty map for `null`, `{}`, a string, or an error body (`{code: -1121}`), never throws.
- [ ] **Step 3: Implement** in `parsers.ts` (exports: `parseBinanceCatalog`, `parseBinancePrices`, `parseBinanceVolumes`, `parseMexcCatalog`, `parseMexcPrices`, `parseMexcVolumes`, `parseKucoinCatalog`, `parseKucoinPrices`, `parseOkxCatalog`, `parseOkxPrices`). Shared helpers:

```ts
const USDT = /^[A-Z0-9]{2,15}USDT$/;
const positive = (v: unknown): number | null => {
  const n = typeof v === 'string' || typeof v === 'number' ? Number(v) : NaN;
  return Number.isFinite(n) && n > 0 ? n : null;
};
const fromDash = (s: string): string => s.replace('-', '');
function priceRow(symbol: string, bid: unknown, ask: unknown, volume?: unknown): PriceRow | null {
  const b = positive(bid); const a = positive(ask);
  if (!USDT.test(symbol) || b === null || a === null || a < b) return null;
  const v = positive(volume);
  return v === null ? { symbol, bid: b, ask: a } : { symbol, bid: b, ask: a, volume24hUsd: v };
}
```

Binance catalog: `status === 'TRADING' && quoteAsset === 'USDT' && isSpotTradingAllowed !== false`; MEXC: `String(status) === '1' && isSpotTradingAllowed !== false && quoteAsset === 'USDT'`; KuCoin: `data[]` with `enableTrading === true && quoteCurrency === 'USDT'`; OKX: `data[]` with `state === 'live' && quoteCcy === 'USDT'`.
- [ ] **Step 4:** run the spec: passes. **Step 5: Checkpoint.**

## Task 3: Sources (URLs, timeouts, wiring)

**Files:** create `sources.ts`, `sources.spec.ts`.

- [ ] **Step 1: Failing tests** with a stub `fetchFn` that records URLs: each source calls exactly the URLs in the spec table (Binance catalog URL has `symbolStatus=TRADING&permissions=SPOT&showPermissionSets=false`); a non-2xx response throws an error whose message contains the exchange name and status; a timeout aborts (use a stub that never resolves and a 20 ms timeout override); the catalog call uses the longer timeout.
- [ ] **Step 2: Implement** `createSources(fetchFn: typeof fetch = fetch, timeouts = { catalogMs: 45_000, callMs: 15_000 }): InstrumentSource[]` using one `getJson(exchange, url, ms)` helper (AbortController, `Accept: application/json`, throws `${label}: HTTP ${status}`). Binance and MEXC define `fetchVolumes`; KuCoin and OKX do not (their price rows carry volume).
- [ ] **Step 3-4:** run, pass. **Step 5: Checkpoint.**

## Task 4: `InstrumentsService`

**Files:** create `instruments.service.ts`, `instruments.service.spec.ts`; modify `src/app/config.ts` (add `instrumentsEnabled`, `instrumentsPriceIntervalMs` 3000, `instrumentsVolumeIntervalMs` 30000, `instrumentsCatalogIntervalMs` 1800000, `instrumentsMaxAgeMs` = `feedStaleAfterMs`).

- [ ] **Step 1: Failing tests** with fake sources (`InstrumentSource` objects with jest fns) and an injectable clock `now()`:
  - `refreshCatalog` then `refreshPrices` fills `get('binance','ETHUSDT')` with bid, ask, `spreadBps`, `ageMs`;
  - `search`: empty `q` returns top by volume (volume-less last, then alphabetical); `q='eth'` matches symbol prefix and base prefix, case-insensitive; `limit` clamps 1..200; unknown exchange returns `[]`;
  - **freshness:** `referenceQuote(ex, sym, 10_000)` is the quote at 9.9 s, `null` at 10.1 s, `null` for an unlisted symbol;
  - **failure isolation:** a source whose `fetchPrices` rejects leaves the others updating, sets `lastError`, keeps old rows (which then age out);
  - a catalog refresh that rejects keeps the previous catalog; `listed()` is false before the first successful catalog;
  - a symbol that leaves the catalog stops being searchable and `listed()` is false;
  - an `inflight` guard: two overlapping `refreshPrices` calls hit the source once;
  - volume merge: `fetchVolumes` result is joined by symbol; a source without `fetchVolumes` uses the `volume24hUsd` in its price rows;
  - `liquidity()` returns `{spreadBps, volume24hUsd}` with `null` for unknowns;
  - `status()` per exchange; `INSTRUMENTS_ENABLED=false` means no timers start and lookups return null.
- [ ] **Step 2: Implement.** Class `@Injectable() InstrumentsService implements OnModuleInit, OnModuleDestroy`. Constructor takes optional `(sources: InstrumentSource[] = createSources(), now: () => number = Date.now)` through a Nest provider factory so tests can construct it directly. State per exchange: `catalog: Map<string, CatalogEntry>`, `prices: Map<string, {bid, ask, volume24hUsd?, at}>`, `volumes: Map<string, number>`, status fields. Timers via `setInterval(...).unref()`. First refresh at boot is fire-and-forget with errors logged, never thrown. Methods exactly as in the spec: `search`, `get`, `listed`, `referenceQuote`, `liquidity`, `status`.
- [ ] **Step 3-4:** run, pass. **Step 5: Checkpoint.**

## Task 5: HTTP endpoints, module, wiring

**Files:** create `query.ts`, `query.spec.ts`, `instruments.controller.ts`, `instruments.module.ts`; modify `src/app/app.module.ts`.

- [ ] **Step 1: Failing tests** for `parseSearchQuery`: defaults `{exchange:'binance', q:'', limit:50}`; `exchange=Okx` lowercases; invalid exchange, `limit=0`, `limit=500`, `limit=abc`, `q` over 20 chars, or `q` with characters outside `[A-Za-z0-9 ._-]` are rejected with a message; `parseSymbolParams('binance','ETHUSDT')` accepts, `('binance','eth/usdt')` and `('foo','ETHUSDT')` reject.
- [ ] **Step 2: Implement** `query.ts` with the same `Parsed<T>` shape as `microstructure/query.ts`.
- [ ] **Step 3:** controller (`@Controller('instruments')`): `@Get()` search, `@Get('status')`, `@Get(':exchange/:symbol')` (404 `{code:'instrument_not_found'}` when `get` is null). Declare `status` before `:exchange/:symbol`. Module exports `InstrumentsService`. Register `InstrumentsModule` in `AppModule`.
- [ ] **Step 4: Smoke test (live, public data):** build (`npx tsc -p tsconfig.build.json`), start `PORT=3999 SSE_PORT=3998 DATABASE_URL=postgres://x@127.0.0.1:1/x ARB_MASTER_KEY=<any 32-byte base64> node --experimental-websocket dist-temp/src/main.js`, then `curl -s "localhost:3999/api/instruments?exchange=mexc&q=eth&limit=3"` returns rows with prices; `curl -s localhost:3999/api/instruments/status` shows catalog sizes and no error for Binance, KuCoin and MEXC (OKX shows its timeout error here; expected).
- [ ] **Step 5: Checkpoint.**

## Task 6: Limits: new fields

**Files:** modify `src/app/settings/limits.ts`, its spec, `limits.service.ts` (read path only).

- [ ] **Step 1: Failing tests:** `DEFAULT_LIMITS` is `{symbols:['BTCUSDT'], maxOrderUsd:250, maxDailyUsd:1000, allowAnySymbol:true, maxSpreadBps:50, minVolume24hUsd:250000}`; `parseLimits` of a legacy object without the new fields returns `allowAnySymbol:false`, `maxSpreadBps:50`, `minVolume24hUsd:250000` (never widens); `parseLimits` of an object **with** `allowAnySymbol:true` and `symbols:[]` succeeds, but `symbols:[]` with `allowAnySymbol:false` still throws "At least one symbol is required"; `maxSpreadBps` must be in 1..1000, `minVolume24hUsd` in 0..1e9; non-boolean `allowAnySymbol` throws. Add a `LimitsService.get()` spec case: a stored row without the new fields yields `allowAnySymbol:false`; no row yields the defaults.
- [ ] **Step 2: Implement.** `OrderLimits` gains the three fields; `parseLimits` applies the table in the spec (the missing-field default for `allowAnySymbol` is `false` here, and `true` only in `DEFAULT_LIMITS`).
- [ ] **Step 3-4:** run `limits.spec.ts` and the settings specs: pass. **Step 5: Checkpoint.**

## Task 7: Guardrail rules and price fallback

**Files:** modify `guardrail.ts`, `guardrail.spec.ts`, `guardrail.service.ts`, `guardrail.service.spec.ts`, `execution.module.ts`.

- [ ] **Step 1: Failing tests, `evaluateOrder`:**
  - symbol in `symbols` passes without a catalog; symbol not in `symbols` with `allowAnySymbol:false` is refused (today's message); with `allowAnySymbol:true` and `ctx.listed === true` passes; `ctx.listed === false` refuses with "is not listed on <exchange>"; `ctx.listed === undefined` (catalog not loaded) refuses with a "symbol list unavailable" message;
  - market order with `ctx.liquidity = {spreadBps: 60, volume24hUsd: 1e6}` refused ("spread 60.0 bps is over the 50 bps limit"); `{20, 100000}` refused ("24h volume $100,000 is under the $250,000 minimum"); `{null, 1e6}` and `{20, null}` refused as unknown; `{20, 1e6}` passes; a **limit** order with bad liquidity passes; `ctx.liquidity === undefined` (live-feed price) skips the rule.
- [ ] **Step 2: Implement.** `GuardContext` gains `listed?: boolean` and `liquidity?: {spreadBps: number | null; volume24hUsd: number | null}`.
- [ ] **Step 3: Failing tests, `GuardrailService`:** BTC on Binance with the live ticker still uses `binancePrice` and passes no `liquidity`; ETH on Binance falls through to a stub `InstrumentsService.referenceQuote` and passes `liquidity` and `listed`; an unlisted symbol has no price and is refused; `referencePriceFor` works for any symbol; with no `InstrumentsService` injected behaviour equals today's.
- [ ] **Step 4: Implement.** Inject `InstrumentsService` as an `@Optional()` constructor argument; in `check` compute `{price, source}` once (`'live' | 'instruments' | null`); pass `listed = instruments.listed(...)` only when the symbol is not in `limits.symbols`, and `liquidity` only for `source === 'instruments'`. `ExecutionModule` imports `InstrumentsModule`.
- [ ] **Step 5:** run the whole `execution/` folder and `settings/`: pass. **Checkpoint.**

## Task 8: Venue read paths take a symbol

**Files:** modify `venues/venue.ts`, `binance-execution.strategy.ts`, `venues/mexc/mexc-venue.ts`, `venues/kucoin/kucoin-venue.ts`, `venues/okx/okx-venue.ts`, and their specs.

- [ ] **Step 1: Failing tests,** one per venue (stubbed network): `cancel('123','ETHUSDT')` puts the right symbol in the request (Binance/MEXC: `symbol=ETHUSDT`; KuCoin `symbol=ETH-USDT`; OKX `instId:'ETH-USDT'`), `getOrder('123','ETHUSDT')` likewise, `getOpenOrders(undefined, ['ETHUSDT','SOLUSDT'])` makes one request per symbol and concatenates; one failing symbol is skipped and the others returned; no symbol arguments keeps today's default-symbol request (existing tests unchanged); the cancelled order returned carries the right `symbol`.
- [ ] **Step 2: Implement.** Interface: `cancel(orderId: string, symbol?: string)`, `getOrder(orderId: string, symbol?: string)`, `getOpenOrders(exchange?: ExchangeType, symbols?: string[])`. Each adapter: `const sym = symbol ?? default`, convert with its existing `toVenueSymbol` when it needs the dash form (an unconvertible symbol returns `null` from cancel/getOrder and is skipped in lists). Cap `symbols` at 20 inside each adapter.
- [ ] **Step 3-4:** run `execution/` specs: pass. **Step 5: Checkpoint.**

## Task 9: Service and controllers: symbol-aware cancel and open orders

**Files:** modify `database.service.ts`, `execution.service.ts`, `execution.controller.ts`, `trades/trades.controller.ts`, specs (`execution.service.spec.ts`).

- [ ] **Step 1: Failing tests:** `cancelOrder('x', {}, 'binance', 'ETHUSDT')` calls `venue.cancel('x','ETHUSDT')`; an invalid symbol (`'eth/usdt'`, or non-USDT for OKX) throws 400 `symbol_invalid` and sends nothing; no symbol keeps `venue.cancel('x', undefined)`; the audit entry's `detail` includes the symbol. `getOpenOrders('mexc')` asks `db.openOrderSymbols('mexc')` and passes the list to the venue; a database failure falls back to no list (venue default only).
- [ ] **Step 2: Implement.** `DatabaseService.openOrderSymbols(exchange, days = 7): Promise<string[]>`:

```ts
const res = await this.query(
  `SELECT DISTINCT symbol FROM arb_orders
    WHERE exchange = $1 AND symbol IS NOT NULL AND created_at >= now() - ($2 || ' days')::interval
      AND status IN ('pending','submitted','open','partially_filled','unknown')
    LIMIT 20`, [exchange, String(days)]);
return (res?.rows ?? []).map((r) => String(r.symbol));
```

  Controllers read `@Query('symbol')`. Validation reuses `parseOrderRequest`'s symbol regexes via a small exported `parseSymbolOnly(exchange, symbol)` in `order-request.ts` (add its spec).
- [ ] **Step 3: SQL check:** the new query is only exercised against a fake pool in unit tests, so run it once for real: extend `deploy/db-dry-run.cjs` with this statement in its rolled-back transaction and run it against local Postgres if available; otherwise record in the final report that it is unverified against real Postgres.
- [ ] **Step 4-5:** run `execution/`, `trades/` specs: pass. **Checkpoint.**

## Task 10: UI plumbing: proxy, types, hooks, helpers

**Files:** modify `lib/backend-proxy.ts` (+ spec: `isAllowedPrefix('instruments')`), create `app/api/instruments/[...path]/route.ts` (GET only, copy the `analytics` route), `lib/instruments.ts` (+ spec), `hooks/useInstruments.ts`, `hooks/useInstrument.ts`.

- [ ] **Step 1: Failing specs** for `lib/instruments.ts`: `fmtPrice(2496.75)` keeps exchange precision with no abbreviation (`fmtFixed`-based), tiny prices (`0.00001234`) keep 4 significant digits, `fmtVolume(143501211.92)` returns a plain full dollar amount (house rule: no abbreviating formatter), `instrumentFresh(info, 10_000)` false when `ageMs` null or over the limit, `INSTRUMENT_MAX_AGE_MS === REFERENCE_PRICE_MAX_AGE_MS`.
- [ ] **Step 2: Implement** the helpers, the hooks (`useInstruments(exchange, q)` polls every 3 s, `useInstrument(exchange, symbol)` polls every 3 s and returns `null` data for 404), both built on `useResource`.
- [ ] **Step 3:** `npm run typecheck`, and `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib` from `arb-monitor/`: pass. **Checkpoint.**

## Task 11: Pure UI helpers: TradingView symbol and watchlist

- [ ] **Step 1: Failing specs.** `tradingViewSymbol('binance','ETHUSDT') === 'BINANCE:ETHUSDT'`, `okx` to `OKX:`, `kucoin` to `KUCOIN:`, `mexc` to `MEXC:`; `tradingViewSymbol('binance','')` returns `null`; garbage is rejected. Watchlist: `toggleFavourite(list, key)` is pure and keeps order and uniqueness; `favouriteKey(exchange, symbol)`; `parseStored(json)` tolerates null, bad JSON and non-array input and caps at 50; `sortWithFavouritesFirst(rows, favs)` is stable.
- [ ] **Step 2: Implement** `lib/tradingview-symbol.ts` and `lib/watchlist.ts` (pure; the `localStorage` read/write is done in the component behind `try/catch`). **Step 3:** run: pass. **Checkpoint.**

## Task 12: Ticket advice mirrors the new rules; Settings gets the switches

**Files:** modify `lib/order-math.ts` (+ spec), `lib/limits-form.ts` (+ spec), `components/settings/OrderLimits.tsx`, `hooks/useLimits.ts` type.

- [ ] **Step 1: Failing specs.** `checkTicket`: a market order for a non-tracked symbol **no longer** errors when `ctx.referencePrice` is provided; with `ctx.referencePrice === null` and a market order it says "Waiting for a fresh live price"; `ctx.limits.allowAnySymbol` true accepts a symbol outside the list, false refuses it; with `ctx.liquidity = {spreadBps: 80, volume24hUsd: 1e6}` and a market order it adds the thin-market problem; limit orders skip it. `limits-form`: parses and validates `allowAnySymbol`, `maxSpreadBps`, `minVolume24hUsd` with the backend's ranges.
- [ ] **Step 2: Implement.** `TicketContext` gains `liquidity?: {spreadBps: number | null; volume24hUsd: number | null}`; `trackedSymbol` remains for the legacy stream price and is used only to choose `ctx.referencePrice`'s source in the component.
- [ ] **Step 3:** Settings UI: a switch "Allow any listed USDT pair" (default on), the symbol list described as "always allowed", and two number fields with plain hints ("Refuse market orders when the gap between buy and sell price is wider than ... %", "...when the pair traded less than $... in 24 hours").
- [ ] **Step 4:** typecheck + specs: pass. **Checkpoint.**

## Task 13: `SymbolPicker`, used by both tickets

**Files:** create `components/symbols/SymbolPicker.tsx`, `symbols.module.css`; modify `OrderTicket.tsx`, `PairTicket.tsx`.

- [ ] **Step 1:** Component contract: `SymbolPicker({exchange, value, onChange, id, label})`; an input that opens a listbox (`role="combobox"`, `aria-expanded`, `aria-controls`, arrow keys, Enter selects, Escape closes); debounced 200 ms `useInstruments`; rows show symbol, price, 24h volume (full dollars) and a favourite star button (`aria-pressed`) backed by `lib/watchlist.ts`; empty and error states use existing `EmptyState`/`InlineAlert`; reuses tokens in `global.css` (no new colours).
- [ ] **Step 2:** `OrderTicket`: replace the allowed-symbols `Field` with the picker; `symbol` state lives in the Trade page and arrives as props (`symbol`, `onSymbolChange`); the price comes from `useInstrument` for any symbol and from the stream `quotes` for the tracked symbol, whichever is fresher; pass `liquidity` into `checkTicket`; the review dialog shows the symbol and exchange prominently. `PairTicket`: the picker queries the buy exchange and shows a note when the sell exchange does not list the symbol (the backend would refuse).
- [ ] **Step 3:** `npm run typecheck`; run the UI against the fixture backend and click through (Task 17). **Checkpoint.**

## Task 14: Market page: all instruments

**Files:** create `components/market/InstrumentBrowser.tsx`; modify `app/market/page.tsx`, `market.module.css`.

- [ ] A panel under the existing matrix: exchange `SegmentedControl`, search input, table (symbol, price, spread bps, 24h volume, "Trade" link to `/trade?exchange=&symbol=` and a favourite star), top 100 by volume unless searching, `aria-live` status line "Showing N of M". Table styles from `ui/table.module.css`. **Checkpoint.**

## Task 15: TradingView panel and the Trade page layout

**Files:** create `components/trade/TradingViewChart.tsx`; modify `app/trade/page.tsx`, `trade.module.css`, `OpenOrders.tsx`.

- [ ] **Step 1:** `TradingViewChart({exchange, symbol})`: builds the symbol with `tradingViewSymbol`; in an effect, creates the container, appends a `<script src="https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js" async>` whose `textContent` is the JSON config (`autosize: true`, `symbol`, `interval: '15'`, `theme: 'dark'`, `style: '1'`, `locale: 'en'`, `allow_symbol_change: false`, `hide_side_toolbar: false`, `backgroundColor` from the dark token, `support_host: 'https://www.tradingview.com'`); cleanup removes the container children; `onerror` and a 12 s "widget never appeared" check show an `InlineAlert` ("The chart could not load. Orders still work."). Under the chart: one line, "Chart prices come from TradingView; the ticket uses the exchange price."
- [ ] **Step 2:** Trade page: `exchange` and `symbol` become page state initialised from `?exchange=&symbol=` (validated: unknown exchange or malformed symbol falls back to defaults), written back with `router.replace` (no history spam); layout is a two-column grid (chart larger, ticket right), one column below 1100 px; the exchange picker and `SymbolPicker` sit above both. A two-leg exposure still hands its closing order to the single ticket.
- [ ] **Step 3:** `OpenOrders` passes `symbol` on cancel (`/api/trades/cancel/:id?exchange=&symbol=`). **Checkpoint.**

## Task 16: Fixture backend, docs

- [ ] `dev/fixture-backend.mjs`: pipe `/api/instruments*` to the real local backend like `/api/analytics`, and serve limits with the new fields. Update `CLAUDE.md` (Architecture: Instruments module, guardrail rules, symbol-aware read paths, TradingView panel and its terms; Build & Test baseline counts; Deployment note: none needed; `INSTRUMENTS_ENABLED`). Update `SERVER-HANDOFF.md` only if ports or nginx change (they do not).

## Task 17: Verification (evidence before claims)

- [ ] `npx tsc -p tsconfig.build.json --noEmit`; `npx jest -c jest.backend.config.js` (all suites green, count reported honestly); `cd arb-monitor-ui && npm run typecheck && npm run build` (no `npm run dev` running at the same time).
- [ ] Live check: backend on :3999 plus the fixture on :3997 plus `LATENCY_BACKEND_URL=http://127.0.0.1:3997 npm run dev`; with Playwright: search "eth" on each reachable exchange, pick it, confirm the ticket shows a live price and the review dialog names the symbol, the chart renders for `BINANCE:`, `KUCOIN:`, `MEXC:` (and `OKX:` if reachable), a bad symbol in the URL falls back, the thin-market refusal shows for a deliberately thin symbol, screenshots saved to `C:/tmp/instruments-shots/`.
- [ ] `git status` and `bd` update; hand off with commit commands, the TradingView terms note, the strong-password reminder, and the unverified items (OKX live, new SQL on real Postgres if not run).

---

## Self-review against the spec

- Pricing (spec 1, 2): Tasks 1-5, 7. Discovery (spec 4): Tasks 10-14. Order lifecycle (spec 3): Tasks 8-9, 15 (cancel with symbol). Chart (spec 5): Tasks 11, 15. Limits fields and defaults (spec 2): Tasks 6, 7, 12. Testing (spec 6): every task is test-first, Task 17 is the integration pass. Deploy (spec 7): intentionally not part of this plan.
- Names used across tasks: `InstrumentsService.{search,get,listed,referenceQuote,liquidity,status}`, `OrderLimits.{allowAnySymbol,maxSpreadBps,minVolume24hUsd}`, `GuardContext.{listed,liquidity}`, venue `cancel/getOrder/getOpenOrders` with the symbol arguments, `DatabaseService.openOrderSymbols`, `tradingViewSymbol`, `SymbolPicker`, `TradingViewChart`. They are spelled the same in every task.
