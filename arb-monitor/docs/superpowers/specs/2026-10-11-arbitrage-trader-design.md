# Arbitrage auto-trader and data management

Date: 2026-10-11. Bead `arb-monitor-k9u` under the epic `arb-monitor-6po`. Builds on
`2026-10-11-arbitrage-scanner-design.md` (slice A: scanner and shadow ledger).

## Why

The owner's product is cross-exchange arbitrage where speed is the edge. The scanner shows gaps; this slice lets the
platform act on them by itself, shows what that made, and gives the owner the tools to manage the data it produces.
The owner asked for: a more proper UI, auto trading that can make profit, and a UI to manage data.

## What it is not

- Not a promise of profit. At depth-confirmed size the expected profit per trade is cents; fees, price moves between
  the legs and leftover positions can make it negative.
- Not millisecond trading. The server is in Mumbai (13 to 140 ms to the exchanges) and prices are 3 s REST snapshots.
  Slice B (WebSocket top-of-book for the candidates) is the next step toward speed.
- Not a way around the order limits. Live goes through the same guarded path as the Trade page.

## Modes

`off` (default after every restart), `dry_run` (same decisions on fresh order books, recorded as simulated trades, nothing
sent), `live` (real orders). The mode is runtime state kept in memory first and in `arb_settings` second: Stop works
with the database down; `off` and `dry_run` survive a restart; `live` never does. `AUTOTRADE_ENABLED=false` switches
the trader off for good. Live needs at least two allowed exchanges that are enabled (`ENABLED_VENUES`) and keyed, and
the typed words `TRADE LIVE`.

## Decision (pure, `decision.ts`)

Per scanner candidate (best clean gaps, at most 5 per 2 s pass, one trade per pass), cheapest rule first: exchange
allowed, symbol allow and block lists, cooldown per route, the gap must close and reopen after a trade, hourly trade
limit, daily loss, venues ready (live), then with fresh books: size from the books, capped by `maxNotionalUsd` (hard cap
1,000 in live) and in live by what the accounts can fund; the gap after fees at that size must reach `minNetBps` and the
profit `minProfitUsd`. Every skip has a named reason, counted and shown ("why it is not trading").

## Execution and accounting

Live calls `ExecutionService.placePair` with `ifOneLegFails: 'auto_close'`: order limits, balance checks, exchange
rules and audit all apply. `pnl.ts` computes realised profit after taker fees from the fills and classifies the result
(`filled_both`, `exposed_dust`, `exposed`, `none`, `error`). `risk.ts` halts live on `exposed`, on 3 failed attempts in
a row, or at the day's loss limit. A pass re-reads the mode right before it trades, so Stop and a mode change cannot
be overtaken by a pass already running (found in review; two specs).

## Settings

One `ArbitrageSettings` document (`scanner`: fee per exchange, volume, gap and spread thresholds; `trader`: limits,
allowed exchanges, symbol lists; `mode`) validated as a partial update (`settings.ts`), kept in memory for the scan
loop and in `arb_settings` key `arbitrage`. The scanner reads the fees on every scan, so the fee an account really pays
changes every figure.

## Data

Table `arb_bot_trades` (id, mode, at, symbol, route, qty, notional, expected and realised profit, status, latency,
order ids, note; BIGINT epoch-ms). `GET /api/data/stats`, `POST /api/data/prune` (only `arb_shadow` and
`arb_bot_trades`, 1 to 3650 days), `GET /api/data/export` (CSV, formulas defused). Orders, fills, keys and settings are
never touched by data management. `arb_shadow` grows by about 680 rows an hour on the real server.

## UI

`/scanner` has four tabs kept in `?tab=`: Gaps (search, filters, sort, a detail dialog showing the arithmetic),
Auto-trader (mode switch, live confirmation dialog listing which exchanges can trade, Stop, red LIVE banner, results,
skip reasons, limits, trades), Data, Settings. The dev fixture backend fakes the trader and data endpoints so every
state can be seen without keys.

## As built and verified (2026-10-11 08:14 UTC release)

Specs: 122 suites, 1605 tests pass. DB rehearsal: 27 steps on the real Postgres, rolled back. Boot rehearsal: live
refused with 400 then 409, bad input 400, a 75 s dry run on real data (2 candidates, 0 traded: they vanished at depth),
0 orders, 0 IPv6 peers. Deployed with the trader in `dry_run`, `ENABLED_VENUES` unset.

## Open

- Replace the simple site password before enabling any venue: three exchanges have keys, and anyone with the password
  could switch the trader to live (the typed words are a fat-finger guard, not authentication).
- Slice B: WebSocket hot list for millisecond lifetimes; then fill-or-cancel legs.
- Real money is only on the owner's explicit instruction.
