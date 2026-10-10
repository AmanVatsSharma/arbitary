# Instruments for every symbol, and a chart beside the ticket (design)

Date: 2026-10-10. Bead: `arb-monitor-3s7`. Status: approved by the owner ("go with all your recommendations").

## Why

The client sees only Bitcoin. Three separate things make the platform BTC-only; the order path itself is not one of them (`parseOrderRequest` takes any explicit symbol, and the four adapters floor sizes from per-symbol public rules).

1. **Pricing.** `GuardrailService.referencePrice` can price only the one symbol the Binance stream tracks (`BINANCE_SYMBOL`) and the one instrument the four lead-lag feeds track. Any other symbol fails closed with "No fresh reference price".
2. **Discovery.** There is no instrument list or search anywhere; the Trade ticket offers only `limits.symbols`, which defaults to `['BTCUSDT']`.
3. **Order lifecycle.** All four adapters fix `cancel`, `getOrder` and `getOpenOrders` to a default symbol (`BINANCE_SYMBOL`, or `BASE_ASSET`+`QUOTE_ASSET` for MEXC, KuCoin and OKX; `binance-execution.strategy.ts:176-234`, `mexc-venue.ts:240-275`, `kucoin-venue.ts:216-245`, `okx-venue.ts:236-271`). Placing an ETH order would work, but it would not appear in Open orders and could not be cancelled. This must be fixed in the same change.

There is also no chart. The UI has no chart library and the backend has no candle code.

## Scope

In: spot, USDT-quoted symbols, on Binance, OKX, KuCoin and MEXC. Search and browse all of them; trade any of them through the existing guarded path; a TradingView chart beside the ticket.

Out (separate specs): futures and perpetuals, strategy builder and auto-trade, more brokers, click-to-order on the chart (impossible with the embed, see Chart), our own candle charts.

## 1. Backend: `src/app/instruments/` (new)

A pure data layer. It never decides whether an order is allowed; the guardrail does.

**Sources**, one per exchange, behind one interface:

```ts
interface InstrumentSource {
  readonly exchange: ExchangeType;
  fetchCatalog(): Promise<CatalogEntry[]>;       // USDT spot symbols that are trading now
  fetchPrices(): Promise<PriceRow[]>;            // bid, ask and, when the same call has it, volume24hUsd
  fetchVolumes?(): Promise<Map<string, number>>; // only where prices lack volume (Binance, MEXC)
}
```

Public endpoints, measured from the dev machine on 2026-10-10 (sizes are the real responses):

| Exchange | Catalog | Prices | 24h USD volume |
|---|---|---|---|
| Binance | `/api/v3/exchangeInfo?symbolStatus=TRADING&permissions=SPOT&showPermissionSets=false` (2.5 MB, 3 s, 506 USDT symbols; unfiltered is 5.9 MB, 16 s) | `/api/v3/ticker/bookTicker` (429 KB) | `/api/v3/ticker/24hr` field `quoteVolume` (1.9 MB) |
| MEXC | `/api/v3/exchangeInfo` (1.6 MB), `status === '1'` and `isSpotTradingAllowed` | `/api/v3/ticker/bookTicker` (193 KB) | `/api/v3/ticker/24hr` field `quoteVolume` (727 KB) |
| KuCoin | `/api/v2/symbols` (693 KB), `enableTrading` and `quoteCurrency === 'USDT'`; symbols are `ETH-USDT` | `/api/v1/market/allTickers` (465 KB): `buy`, `sell` | same call: `volValue` |
| OKX | `/api/v5/public/instruments?instType=SPOT`, `state === 'live'` | `/api/v5/market/tickers?instType=SPOT`: `bidPx`, `askPx` | same call: `volCcy24h` (quote currency for spot) |

**OKX provenance:** okx.com is unreachable from the dev machine (both calls timed out at 22 s). The OKX parser is written from CCXT's implementation and a hand-built fixture labelled as such; the first live OKX read is on the server, exactly as with the OKX order adapter.

**Normalisation:** every symbol is stored as the app's own form (`ETHUSDT`); KuCoin and OKX `ETH-USDT` are mapped by the parser (the adapters keep their own order-time mapping). A row with a missing, zero or non-finite bid or ask is dropped, never defaulted.

**Schedules** (env-tunable, defaults in `config.ts`): prices every 3 s; volumes every 30 s; catalog at boot and every 30 min. Each call has a timeout (catalog 45 s, others 15 s) and an `inflight` guard so a slow response never stacks. One exchange failing only ages out that exchange's rows; the others keep updating, and the last good catalog is kept.

**Service API** (`InstrumentsService`):
- `search({exchange, q, limit})` ranks by 24h volume; `q` matches symbol or base-asset prefix; `limit` default 50, max 200.
- `get(exchange, symbol)` returns `{exchange, symbol, base, quote, bid, ask, spreadBps, volume24hUsd, ageMs}` or `null`.
- `listed(exchange, symbol)` is true only when the catalog has loaded and contains the symbol.
- `referenceQuote(exchange, symbol, maxAgeMs)` returns `{bid, ask}` only when the snapshot is fresh (10 s rule, the same `appConfig.feedStaleAfterMs`), else `null`.
- `liquidity(exchange, symbol)` returns `{spreadBps, volume24hUsd}`; either part is `null` when unknown.
- `status()` per exchange: catalog size, `lastCatalogAt`, `lastPriceAt`, `lastError`.

**HTTP** (read-only, public data, no keys): `GET /api/instruments?exchange=&q=&limit=`, `GET /api/instruments/status`, `GET /api/instruments/:exchange/:symbol` (404 when unlisted). Validation follows `microstructure/query.ts`. The UI proxy allow-list in `backend-proxy.ts` gains the `instruments` prefix. Kill switch: `INSTRUMENTS_ENABLED=false`.

**Load:** about 4 small bulk calls per 3 s, plus the heavier volume and catalog calls on slow timers; memory is a few thousand rows per exchange. The existing BTC feeds are untouched.

## 2. Guardrail and limits (policy decisions, made on the owner's recommendation)

`OrderLimits` gains three fields (stored in the existing `arb_settings` JSON row, so **no SQL migration**):

| Field | Default (no stored row) | Stored row without the field |
|---|---|---|
| `allowAnySymbol: boolean` | `true` | `false` (an explicit earlier allowlist is never widened silently) |
| `maxSpreadBps: number` | 50 | 50 |
| `minVolume24hUsd: number` | 250 000 | 250 000 |

Rules in the pure `evaluateOrder`, in addition to today's:
- **Symbol allowed** if it is in `symbols`, or if `allowAnySymbol` and the exchange's catalog lists it. A symbol the catalog does not list (typo, delisted, wrong exchange) is refused with a plain message. Catalog not loaded means refuse (fail closed).
- **Thin market (market orders only):** refuse when the spread exceeds `maxSpreadBps`, or 24h volume is under `minVolume24hUsd`, or either is unknown. Limit orders are exempt (the price is the user's). Rationale: a market order in an illiquid pair can fill far from the quote; the thresholds are editable, like the other limits.
- **BTC regression guard:** a price that comes from the existing live-feed path (the tracked symbol) skips the thin-market rule, so BTC behaves byte-for-byte as today.
- `parseLimits` requires a non-empty `symbols` only when `allowAnySymbol` is false; `MAX_SYMBOLS` stays 20 (the list becomes "always allowed", mostly useful with the switch off).

`GuardrailService.referencePrice` keeps its two live-feed branches first, then falls back to `InstrumentsService.referenceQuote`. `ExecutionService.placePair` uses the same method, so two-leg orders work for any symbol listed on both exchanges.

## 3. Order lifecycle for any symbol

- `ExchangeVenue.cancel(orderId, symbol?)`, `getOrder(orderId, symbol?)` and `getOpenOrders(exchange?, symbols?)` take the symbol(s); omitted means today's default, so existing tests keep their meaning. Each adapter uses the given symbol in place of its default.
- `ExecutionService.cancelOrder(orderId, ctx, exchange, symbol?)` takes the symbol from a `?symbol=` query parameter, validated with the same symbol rules as an order (and USDT-quoted for OKX and KuCoin). The id that reaches `cancel` is the **exchange's** order id (it comes from the open-orders list, whose rows already carry `symbol`), not our `ord_…` id, so a database lookup by that id would never match; the exchange itself verifies the id and symbol pair, and a wrong pair just fails to cancel. No symbol means the default symbol, exactly as before.
- `getOpenOrders` queries every distinct symbol this app has an unfinished order in on that exchange (from `arb_orders`, status open, partially filled, submitted or unknown) plus the default symbol, capped at 20, sequentially. A failed symbol is logged and skipped, never fails the rest. Orders placed outside this app were never listed and still are not.
- Fills already come from the app's own record (`/api/trades/fills`), which carries `symbol`; nothing to change. The legacy `GET /api/execution/trades` (Binance default symbol) is left as is and documented.

## 4. UI

- **`SymbolPicker`** (new, searchable, keyboard-operable, accessible combobox): exchange-scoped, debounced 200 ms query to `/api/instruments`, rows show symbol, price and 24h volume, with a star to keep favourites (browser `localStorage`, pure helper in `lib/watchlist.ts`). Used by the single ticket, the two-leg ticket, the chart header and the Market page.
- **Market page:** a new "All instruments" panel (search, exchange switch, top by volume, price polled with `useResource`), each row linking to `/trade?exchange=&symbol=`.
- **Trade page:** `symbol` becomes page state, deep-linkable by `?exchange=&symbol=`. Layout: chart on the left, ticket on the right (stacked below 1100 px). Changing the symbol or exchange on either side changes both.
- **Ticket:** `checkTicket` drops the "market orders are only available for the tracked symbol" error; the price for a non-tracked symbol comes from `useInstrument` (polled every 3 s, the same 10 s freshness as the server) and it mirrors the new rules (listed, spread, volume). It stays advisory; the backend re-checks.
- **Settings:** the limits form gains the allow-any switch and the two thin-market thresholds, with plain wording.
- **Open orders** pass the symbol on cancel.

## 5. Chart: the TradingView Advanced Chart widget (the owner's choice)

- Component `TradingViewChart`: injects `https://s3.tradingview.com/external-embedding/embed-widget-advanced-chart.js` with a JSON config (dark theme, `autosize`, `symbol`, `allow_symbol_change: false` so the chart always follows our picker), and removes it on unmount or symbol change. The script renders an iframe from `s.tradingview.com` / `www.tradingview-widget.com`, so TradingView code never shares our page's JavaScript origin. The widget receives no keys, balances or order data.
- Symbol mapping, pure and specced (`lib/tradingview-symbol.ts`): `BINANCE:ETHUSDT`, `OKX:ETHUSDT`, `KUCOIN:ETHUSDT`, `MEXC:ETHUSDT`. The prefixes are checked in a real browser during the build; a symbol TradingView does not know shows its own "invalid symbol" message plus our hint.
- **Limits, shown to the user:** the chart's prices are TradingView's feed, not the exchange's order price; the ticket shows the exchange price. Clicking the chart cannot place an order (the embed has no hook into our guarded path); "trade from the chart" means chart and ticket side by side with one shared symbol. TradingView's attribution is left as the widget draws it.
- If the script is blocked or offline, the panel says so and the ticket keeps working.
- **Terms:** TradingView's free widgets are free with attribution, but their terms say they do not permit commercial usage of their services except by separate agreement, and do not say whether a client-facing trading product counts. This is for the owner to settle with TradingView before charging clients for the platform. The chart panel is isolated, so removing or replacing it later touches one component.

## 6. Testing

- Pure units first (TDD): each exchange parser against **real captured responses** (trimmed fixtures from the 2026-10-10 probe for Binance, MEXC, KuCoin; the OKX fixture hand-built from CCXT and labelled), `InstrumentsService` with stubbed sources and a fake clock (freshness, per-exchange failure isolation, search ranking), `evaluateOrder` new rules, `parseLimits`, `GuardrailService` fallback, venue read paths with a stubbed network (symbol reaches the request), `ExecutionService` cancel and open-orders symbol resolution, and UI helpers (`tradingview-symbol`, `watchlist`, `order-math`, `instrument-format`) using relative imports only.
- All existing suites (70 suites, 771 tests) must stay green; no test sends a real order.
- Integration: start the real backend locally against live public endpoints, read `/api/instruments*`, run the fixture backend and the UI, and drive the Trade page in a browser (search, pick, chart renders for all four prefixes where reachable, ticket pricing, review dialog). Screenshots for the report.
- Not testable here: any real order (no keys, by policy) and OKX live reads.

## 7. Deploy (not done in this change)

No SQL change, no new required env var. After the owner agrees: build, rehearse per the CLAUDE.md procedure (the limits row stays compatible in both directions), swap with named `pm2 restart`, verify. `deploy/db-dry-run.cjs` need not change because the schema is untouched, but it should be run once before the deploy anyway. **Before any exchange key is connected the site password must be replaced with a strong one** (the current one is deliberately simple), because with every instrument tradable a stolen password is worth more.

## Decisions taken without asking (owner delegated)

1. `allowAnySymbol` defaults to `true` on a database with no stored limits; a stored row keeps its explicit allowlist.
2. Thin-market thresholds: spread at most 50 bps, 24h volume at least $250 000, market orders only.
3. Favourites in browser storage, not the database.
4. No deploy and no commit without a further go-ahead.

## As built (2026-10-10): where the build differed from the design

Written after the build and a real-browser test pass, so the next reader does not rediscover these.

- **`GET /api/instruments/:exchange/:symbol` has three answers, not two.** 404 `instrument_not_found` only once the exchange's list has loaded; **503 `catalog_unavailable`** before that (OKX from a network that cannot reach okx.com, or the first seconds after boot). "Not listed" must never be a guess. The ticket and pickers say "Prices unavailable" for the 503.
- **The search route is an optional catch-all** (`app/api/instruments/[[...path]]`): the search itself is `/api/instruments` with no sub-path, which a plain `[...path]` does not match (Next answered with an HTML 404 page).
- **Cancel carries the market, and so does the closing order.** Open-orders rows already carry `symbol`; the UI passes it on cancel (`?symbol=`). A two-leg result hands its closing order to the single ticket together with `pair.symbol`, so it can never be placed on whatever symbol the page shows by then.
- **Stale-data guard.** `useInstrument` tags each answer with the exchange and symbol it was fetched for and only exposes it for that exact pair; without this, the ticket showed the previous symbol's price for one poll after a symbol change. The price's age also includes the time since the poll (the server reports the age when it answered).
- **TradingView embed shape.** TradingView's script finds its container through the `tradingview-widget-container` class **on the script's parent** and throws if that element is removed before the script has run. The component therefore creates one container per run and, on cleanup, only hides it; it is removed after the script settles. Both mistakes (an unclassed wrapper, an early removal) were made once during the build and caught in the browser, not by the type-checker.
- **Verified in a real browser against live data:** `BINANCE:`, `KUCOIN:`, `MEXC:` and `OKX:` symbols all render in TradingView; the picker, the Market-page browser, favourites (localStorage), the thin-market block (MEXC ETHWUSDT, about $82k volume, market order refused, limit order allowed), the two-leg preview for SOL across KuCoin and MEXC, the review dialog and the Settings form.
- **New SQL checked on real Postgres:** `DatabaseService.openOrderSymbols` was run in a transaction that was rolled back, against a TEMP table, so nothing persisted (7-day window, exchange filter, status filter, null symbols all behaved).
- **Still unverified (cannot be verified from the dev machine):** OKX's public list and ticker shapes (fixtures are hand-built from CCXT), and OKX's live order read paths. First live read is on the server.
- **Not changed, noticed:** the Market page's route table still carries the old notice "Orders can only be placed on Binance", which predates the multi-exchange work.
