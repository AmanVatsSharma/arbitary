# Native chart terminal (design)

Date: 2026-10-10. Bead: `arb-monitor-dld`. Status: approved by the owner ("make our own chart, not a widget, full width, every feature for proper trading, then deploy"). Supersedes the chart part of `2026-10-10-instruments-and-charts-design.md` (the TradingView widget is removed; instruments, pricing and the guardrail from that spec stay).

## Why

The TradingView embed could never trade (no hook into the guarded path), showed another feed's prices, was boxed beside the ticket, and carried an unclear licence for a client-facing product. The owner wants a terminal that looks and behaves like their own product: a full-width chart that is part of the trading flow.

## Scope

**In:** a dependency-free canvas chart engine; candles, depth and trades from the exchanges' public REST endpoints through a new backend module; a full-width Trade page (market bar, chart, order book, trade tape, ticket, orders, fills); trading from the chart through the existing reviewed, guarded ticket; deployment.

**Out (separate work):** stop and take-profit orders (the four adapters place market and limit orders only), price alerts, multi-chart layouts, WebSocket streaming to the browser (polling a server cache is enough and keeps the shared server's load bounded), strategies and auto-trade.

## 1. Backend: `src/app/marketdata/` (new, read-only, public data, no keys)

`GET /api/market/candles?exchange=&symbol=&interval=&limit=&before=`, `GET /api/market/depth?exchange=&symbol=&levels=`, `GET /api/market/trades?exchange=&symbol=&limit=`. Every parameter is validated (`query.ts`, same style as `instruments/query.ts`): USDT symbols only, intervals from `1m 5m 15m 30m 1h 4h 1d 1w`.

Upstream endpoints (shapes captured live on 2026-10-10 unless stated):

| | Candles | Depth | Trades |
|---|---|---|---|
| Binance | `/api/v3/klines` `[openTime, o, h, l, c, baseVol, closeTime, quoteVol, ...]`, up to 1000, `endTime` pages back | `/api/v3/depth` `{bids, asks}` of `[price, qty]` | `/api/v3/trades` `[{id, price, qty, time, isBuyerMaker}]` |
| MEXC | `/api/v3/klines` same layout, **500 max**, intervals `1m 5m 15m 30m 60m 4h 1d 1W` (**`1h` and `1w` are rejected**), `endTime` pages back | `/api/v3/depth` | `/api/v3/trades` `isBuyerMaker` |
| KuCoin | `/api/v1/market/candles?type=15min&symbol=ETH-USDT&startAt&endAt` (seconds), rows **`[time, open, CLOSE, HIGH, LOW, vol, turnover]`, newest first**, up to 1500, types `1min 5min 15min 30min 1hour 4hour 1day 1week` | `/api/v1/market/orderbook/level2_20` `{data:{bids, asks}}` | `/api/v1/market/histories` oldest first, **time in nanoseconds**, `side` is the taker side |
| OKX | `/api/v5/market/candles` `[ts, o, h, l, c, vol, volCcy, volCcyQuote, confirm]`, bars `1m 5m 15m 30m 1H 4H 1Dutc 1Wutc`, `history-candles` for older | `/api/v5/market/books` | `/api/v5/market/trades` |

**OKX provenance:** unreachable from the dev machine; its parsers and fixtures come from OKX's documented shapes and CCXT and are labelled unverified, as with every other OKX piece.

Normalised outputs (shared types): `Candle {t, o, h, l, c, v}` ascending by open time, `v` in base units; `DepthSnapshot {bids, asks, at}` best first; `PublicTrade {id, t, price, qty, side}` newest first, `side` the taker side.

**Load protection** (the server is shared): a TTL cache per request key (latest candles 1 s, history 5 min, depth 1 s, trades 1.5 s) with in-flight sharing, so any number of open terminals cost one upstream call per key per TTL; a per-exchange budget of 10 uncached upstream calls per second beyond which a cached copy (even stale) is served, else 429 `busy`; a failed upstream serves the last copy for up to 30 s marked `stale: true`; `MARKETDATA_ENABLED=false` is the kill switch. The UI proxy allow-list gains the `market` prefix.

## 2. The chart engine (`arb-monitor-ui/src/lib/chart/`, pure, specced) and component (`components/chart/`)

Pure modules (relative imports only, no React, no DOM): `scale` (price and bar-index scales, linear and log, nice ticks), `viewport` (zoom about a point, pan, fit, clamping, auto-scale to the visible range), `candles` (merge a live poll, prepend history, Heikin-Ashi, 24h stats), `indicators` (SMA, EMA, Bollinger, VWAP, RSI, MACD, volume average), `drawings` (trend line, horizontal line, vertical line, rectangle, Fibonacci, measure: model, hit-test, move, validated storage), `axis-format` (price, time per interval, compact volume), `layout` (panes and axes rectangles), `render` (drawing functions over a minimal context interface so they can be tested with a recording fake) and `interaction` (a pure reducer for pan, crosshair, drawing and selection).

Features: candles, Heikin-Ashi, OHLC bars, line, area; timeframes 1m to 1w; wheel zoom, drag pan, double-click to reset, keyboard (arrows, plus and minus); crosshair with an OHLC and volume legend and indicator values; last-price line with a candle countdown; log and linear price scale; volume pane; overlays SMA, EMA, Bollinger, VWAP; panes RSI and MACD; drawing tools (trend line, horizontal line, vertical line, rectangle, Fibonacci retracement, measure) with select, move and delete, kept per exchange and symbol in `localStorage`; PNG export; fullscreen. Older history loads as the user pans left. The last candle updates from a 2 s poll of the server cache, never faster than the cache.

**Trading from the chart** (the thing the widget could not do): a hover guide on the price axis offers "Buy limit" and "Sell limit" at that price; clicking fills the **existing ticket** (side, limit, price) and focuses it, nothing is sent: the same review dialog and guarded path as ever. Open orders of the shown market are drawn as horizontal lines with side, size and a cancel button (the existing cancel dialog); fills are markers on their candle. Order-book rows set the ticket price the same way.

## 3. The terminal page

Market bar (exchange, symbol picker, last price, 24h change, high, low and volume), then the chart across the full width of the content area (height `clamp(440px, 64vh, 780px)`, with a fullscreen toggle), then a row of ticket, order book and trade tape (stacked on a narrow screen), then open orders and fills. The ticket gains quick-size buttons (25, 50, 75, 100 percent of the available balance, floored). Order book and tape are polled from the server cache every 1.5 s.

## 4. Removed

The TradingView component, its symbol mapping and its terms bead (`arb-monitor-a2i`, closed as superseded). `CLAUDE.md` is rewritten accordingly.

## 5. Testing

Pure units first (TDD): parsers against real captured responses (trimmed fixtures for Binance, MEXC, KuCoin; hand-built OKX, labelled), the service with a fake clock and stubbed fetch (cache, in-flight sharing, budget, stale-on-error), query validation, and every pure chart module with known values (indicators checked against hand-computed series, scales and viewport with exact numbers, drawings hit-tests, the interaction reducer). Then the real backend against live exchanges, then a real-browser pass (Playwright) of every feature with screenshots. All earlier suites stay green.

## 6. Deploy

Per the CLAUDE.md procedure: read-only recon, committed tree, build, stage beside the live dirs, rehearse (including the new SQL from the previous slice) and exercise the staged API on spare loopback ports, swap API then UI, verify through the public URL (nginx basic auth, password read from the laptop file and never printed), roll back on any failure. No SQL schema change; no new required env var; new optional kill switches `INSTRUMENTS_ENABLED` and `MARKETDATA_ENABLED`. `ENABLED_VENUES` stays unset: only Binance can place orders, no key is connected, so nothing can trade until the owner connects one.

## As built (2026-10-10)

What differs from the plan above, and what was learned on the way.

- **Engine.** The horizontal axis is a bar index (`Viewport {barSpacing, rightIndex}`), not a time scale, so weekends and gaps never leave holes; drawings are anchored to time and price and `time-index.ts` converts them to bars. A separate `interaction` reducer was not needed: pointer handling lives in `TradeChart` and only calls pure functions (`zoomAt`, `panBy`, `hitDrawing`, `moveDrawing`, `moveHandle`). `render.ts` draws on a minimal `Ctx2D` interface so a recording fake can assert what is painted. `candles-state.ts` is a reducer that ignores any action tagged with another exchange, symbol or timeframe (a slow answer for the market the user already left is never drawn).
- **Backend.** `MarketDataService` also slices what the exchange returned to the asked limit (KuCoin ignores `count` and `levels`), and every waiter on a shared in-flight call gets the same stale copy or the same typed error when it fails.
- **A real bug found on the way (bead `arb-monitor-c3r`, fixed before deploy):** the Binance adapter rounded every price to 2 decimals and every size to 5. With any-symbol trading that could send an order at a price far from the one chosen. It now reads each symbol's own tick, step, minimum quantity and notional (`execution/binance-rules.ts`); an order that breaks a rule is refused before anything is sent.
- **Shared types.** Backend code and UI `lib/` specs may only `import type` from `@arb-monitor/shared-types`: a value import breaks jest's haste map and would crash the server, where that package is not deployed.
- **Exchange picker.** Every exchange can be opened; whether it can take an order only affects the ticket. (An earlier version greyed out unconnected exchanges and silently bounced a request for OKX to Binance as soon as Binance was connected.)
- **Errors.** Market data failures show the server's own short reason ("OKX: timed out after 10000 ms") instead of "Request failed".
- **Browser pass.** Done on the fixture backend with real market data: Escape closes the Indicators menu (was missing), the measure label no longer sits on the box edge (fixed), the legend has a soft halo so it stays readable over candles. OKX reads could not be tested from the dev machine (okx.com unreachable): the page showed its error states correctly; the first real read is on the server after deploy.
