# Real orders on every exchange (spot, then two-leg)

Date: 2026-10-06. Status: design approved by the owner in conversation (scope: spot orders per exchange
**and** a two-leg arbitrage ticket; keys protected by a password in front of the site; the owner chooses
what happens when one leg fails, per trade). Bead: `arbitary-a4f` follow-up.

## Problem

Only Binance can place orders. OKX, KuCoin and MEXC are price feeds. The owner wants real orders on all
four, and a ticket that buys on one exchange and sells on another.

## Hard constraints (from `CLAUDE.md`, unchanged)

- All trades are real. No mock, paper or testnet path in the app. Test doubles live only in `*.spec.ts`.
- One choke point: `ExecutionService.placeOrder`. An explicit, exact symbol. Fail closed without a fresh
  reference price or without the database.
- Mainnet only: each exchange's base URL is a constant in code, never a setting or an input.
- Keys are never returned, logged or put in chat. They are encrypted at rest (AES-256-GCM, `ARB_MASTER_KEY`).
- Going live with real money, connecting keys, deploying and changing the shared server's nginx each
  need the owner's explicit say-so. This design builds and tests; it does not do those.

## Non-goals

Margin, futures, transfers between exchanges, withdrawals, auto-trading on signals (project C), symbols
that do not end in `USDT` on the new exchanges.

## Architecture

**Venue adapter.** The Binance-only `ExecutionStrategy` becomes one interface with four implementations:

```
ExchangeVenue {
  id: 'binance' | 'okx' | 'kucoin' | 'mexc'
  isConfigured: boolean
  configure(credentials) / clear()
  toVenueSymbol(symbol)            // BTCUSDT -> BTC-USDT for OKX and KuCoin, unchanged for Binance and MEXC
  placeOrder(order)                // returns the order with its venue id and fills, or throws a classified error
  getBalances()
  validateKey(credentials)         // read-only calls; returns permissions and warnings, never trades
}
```

A `VenueRegistry` maps the id to its venue. `ExecutionService.placeOrder` takes a **required** exchange
id, picks the venue, then runs the unchanged sequence: parse, connected?, guardrails, send, persist, audit.
Binance's behaviour and tests stay as they are (its adapter wraps the existing strategy).

**Per-exchange constants.** Base URL, signing scheme and symbol rules live in one file per venue
(`execution/venues/<id>/`), each with its own signing function covered by tests that use the vectors in
the exchange's own documentation.

**Outcome classes (same as Binance today).** A definitive rejection (HTTP 4xx with an exchange code) is
stored as `failed`. An unconfirmed outcome (timeout, 5xx, dropped connection) is stored as `unknown`
**with its notional**, so the daily limit cannot under-count an order that may exist, and the UI tells
the user to check the exchange before retrying.

**Safety switch.** `ENABLED_VENUES` (env, default `binance`) lists the exchanges that may place orders.
Deploying this code enables nothing new. The owner turns an exchange on deliberately.

## Credentials

- `arb_credentials` gains `api_passphrase_enc bytea NULL` (idempotent `ADD COLUMN IF NOT EXISTS` at boot,
  rehearsed in a rolled-back transaction on the server before it goes live). OKX and KuCoin require it.
- One row per exchange, already keyed by `exchange`. `CredentialsService` becomes per exchange.
- **Key validation never trades.** Binance (existing) and OKX (`/api/v5/account/config` permission list)
  can reveal withdrawal permission, and a key with withdrawals is rejected (422 `withdrawals_enabled`).
  KuCoin and MEXC give no such endpoint that we know of: the key is verified by a read-only authenticated
  call, stored with `permissions.withdrawUnknown = true`, and the Settings form requires a tick that the
  key was created trade-only and IP-restricted. (Each claim here is verified against the exchange's
  official documentation when its adapter is built.)

## Limits and reference price

The limits (symbol allowlist, per-order and per-day USD caps) are the same for every exchange, and the
daily cap counts all exchanges together (it already sums `arb_orders.notional_usd`). The reference price
for the guardrail comes from the live feeds already recorded for all four venues (`TickStore`), for the
chosen venue and side, and must be fresh (10 s, as today). Without it the order is refused.

## Settings, portfolio, UI

- `GET/PUT/DELETE /api/settings/exchanges/:id`. The existing `/api/settings/exchange` keeps working for
  Binance. `PUT` takes `apiKey`, `apiSecret` and, for OKX and KuCoin, `passphrase`; it rejects any
  `baseUrl` (400) as today.
- `GET /api/portfolio/:exchange` (balances valued with public prices) plus an aggregate view.
- Settings: one card per exchange (status, last four characters, connect, replace, remove, the trade-only
  tick where needed). Top bar: one chip per connected exchange. Trade: an exchange picker (only connected
  and enabled exchanges selectable), the same review dialog, orders table with an exchange column.
- `lib/backend-proxy.ts` needs no new prefix (`settings`, `execution`, `trades`, `portfolio` exist).

## Two-leg ticket (piece 2)

`POST /api/execution/pair` with `symbol`, `size`, `buyExchange`, `sellExchange`, `ifOneLegFails`.

Preconditions, each failing closed with its own code, before anything is sent: both exchanges enabled and
connected; USDT on the buy exchange covers the buy notional; BTC on the sell exchange covers the size; both
legs pass the guardrails (each leg against the per-order cap, both against the daily cap); fresh prices
on both. The ticket shows the expected net result after both fees; a negative result needs an explicit
tick to continue.

Legs are **market orders in the first version** (see `plans/2026-10-06-two-leg-ticket.md`): MEXC's BTCUSDT does not offer an
IOC type and the others spell it differently, so IOC legs are a later piece of work. A market order never rests on a book either;
price protection is the pre-trade edge check plus the per-order and per-day caps. **The owner chooses, per ticket, what happens if exactly one leg
fills** (default: show it):

| `ifOneLegFails` | Behaviour |
|---|---|
| `show` (default) | Send both legs together. If one fills and the other does not, record the exposure, show it prominently with a one-click close, and trade nothing further on its own. |
| `auto_close` | Send both together. If one fills and the other does not, immediately send a market order to reverse the filled leg on its own exchange, and record both. |
| `sequential` | Send the first leg (the owner picks which); send the second only after the first has filled. If the second then fails, the exposure is shown as in `show`. |

Every attempt is audited with both legs, the policy and the outcome (`filled_both`, `exposed`, `none`).
A pair outcome table or a `pair_id` on the order rows ties the legs together (decided in that plan).

## Testing

Per adapter: signing against documented vectors; request building for market and limit orders; response
parsing for fill, partial fill and rejection; the outcome classifier (definitive vs unconfirmed); balances
parsing; key validation with a stubbed `fetch`. Per service: routing by exchange, guardrail refusal without
a reference price, `ENABLED_VENUES` refusal, unknown outcome counted toward the daily cap. UI: pure-logic
specs only (relative imports), plus browser checks with the fixture backend. **No test sends a real order.**

Verification with real keys is the owner's step, in this order per exchange, using small amounts: connect
the key (read-only validation runs), look at the balance, then one order at the exchange's minimum size.

## Rollout order

1. Foundation: adapter interface, registry, Binance adapter, `ENABLED_VENUES`, per-exchange credentials
   (passphrase column) and Settings API. No behaviour change for Binance.
2. MEXC, then KuCoin, then OKX adapters (each its own plan, each shippable on its own).
3. Settings and Trade UI for the picker, cards and balances.
4. Two-leg ticket.
5. Deploy: database rehearsal for the new column, nginx password (owner approves; the saved
   `.htpasswd` recipe in `CLAUDE.md`), `ENABLED_VENUES` left at `binance` until the owner enables more.

## Risks stated up front

- Code for an exchange cannot be proven against real money without the owner's keys; the first live order
  per exchange must be tiny and watched.
- KuCoin and MEXC keys cannot be checked for withdrawal permission by us.
- Two exchanges cannot be made atomic: one-leg-filled is a real outcome, which is why the policy is the
  owner's per-ticket choice and why `show` is the default.
- Fees dominate the measured follow edge (0.3 to 1 bp against 5 to 10 bps). A two-leg trade at standard
  fees loses money unless the quoted price gap between the exchanges is larger than both fees plus
  the spreads. The ticket's expected-result line exists for this reason.
