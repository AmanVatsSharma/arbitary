# Arbitrage scanner and shadow mode (design)

Date: 2026-10-11. Bead: `arb-monitor-6po` (slice A). The owner's direction (2026-10-10): this product is cross-exchange arbitrage where speed is the edge. Chosen first slice: **scanner + shadow mode**, on **standard fees** (taker 10 bps, MEXC 5; `appConfig.takerFeeBps`). **It places no orders and uses no keys.**

## Why this first

Measured on 2026-10-10 from the Mumbai server: order round-trips to the exchanges take 13 to 140 ms, the BTC gap between exchanges is 0.4 to 0.8 bps and a round trip costs about 20 bps in taker fees, so BTC is negative after fees at every moment. Whether any edge exists anywhere has to be found by looking at all pairs, and whether a gap lasts longer than our latency has to be measured. Speed work (WebSocket order entry, a server near the matching engines, the Rust engine) only pays off if the scanner finds real, durable gaps.

## What it does

1. **Scan.** Every 3 s (the instruments snapshot cadence), for every USDT symbol listed on two or more exchanges with fresh prices, pick the best directed pair (buy at the lowest ask, sell at the highest bid, different exchanges) and compute `gross bps = (bid_sell - ask_buy) / ask_buy` and `net bps = gross - fee_buy - fee_sell` (taker both legs). Rank by net bps.
2. **Flags, never silent filtering.** `suspicious_gap` (gross above 300 bps: usually the same ticker on two different assets, a halted market or a stale quote), `thin` (24h volume on a leg below the minimum), `volume_unknown`, `wide_spread` (a venue's own bid-ask gap above 50 bps). The page hides flagged rows by default and shows them on request.
3. **Depth-aware size.** For the few candidates within 2 bps of profitable, read both order books (the market-data cache, so one upstream call per key per second) and walk them level by level: buy the asks and sell the bids while the next unit still nets positive after both fees, up to the per-order USD cap. Result: the quantity, the notional, the average prices and the **expected net profit in USD**. A gap that is 3 bps wide on 40 USDT of depth is worth cents; this says so.
4. **Shadow ledger.** An opportunity becomes a shadow record when its net bps reaches 0 and it is unflagged; it stays open while the net stays at or above -1 bp (hysteresis, so a quote flicker is not a new event) and closes when it falls below or the quote goes stale. A record keeps: the route, when it opened and last seen, its lifetime, the net bps at the open and at the peak, the depth-confirmed size and profit at the open, and the round-trip times of the two venues at that moment. Records are saved to Postgres (`arb_shadow`, additive and idempotent) so history survives a restart.
5. **Honest summary.** Count, median and longest lifetime, how many records outlived the two legs' round trips, total hypothetical profit. Every figure says it is **what the scanner saw in 3-second snapshots, not trades and not proof it could have been captured**.

## Limits stated up front

The prices are REST snapshots at most 3 s old, so a gap's lifetime is measured to 3 s resolution only: a record "seen once" lived anywhere from under a second to 3 s. Order latency (13 to 140 ms) is far below that, so the snapshot cannot say whether a gap survives a round trip. **Slice B** (separate work) puts the top candidates on WebSocket top-of-book feeds to measure lifetimes at the millisecond level against our measured delays. Transfer and withdrawal are out of scope on purpose: the model is pre-funded balances on both exchanges, so a trade moves no coins between exchanges.

## Components

- `src/app/scanner/scan.ts` (pure): grouping, best pair per symbol, gross and net bps, flags.
- `src/app/scanner/depth.ts` (pure): the two-pointer book walk and the profit at size.
- `src/app/scanner/shadow.ts` (pure): the tracker (open, update, close with hysteresis) and the summary.
- `src/app/scanner/scanner.service.ts`: the 3 s loop, reads `InstrumentsService.all`, asks `MarketDataService.depth` for candidates, feeds the tracker, saves closed records; kill switch `SCANNER_ENABLED=false`.
- `src/app/scanner/scanner.controller.ts`: `GET /api/scanner/{opportunities,shadow,status}`.
- `InstrumentsService.all(exchange)`; `DatabaseService.saveShadow / loadShadow`; shared types.
- UI: `/scanner` (live table, shadow ledger, summary), nav entry, proxy prefix `scanner` (GET only).

## Testing

Pure units with hand-computed examples (a 3-venue symbol with known prices, the flags at their thresholds, a two-level book where the answer is 7.5 units and 1.9 USD, hysteresis open and close, a stale quote closing a record), the service with a fake clock and fake sources, the SQL in the rolled-back rehearsal against real Postgres, then the page against the real backend. Deploy per the usual procedure; the only schema change is one new table.
