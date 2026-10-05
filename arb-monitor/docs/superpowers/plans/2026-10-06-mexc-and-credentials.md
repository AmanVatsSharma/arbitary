# MEXC adapter and per-exchange credentials (plan 2)

> Compact plan: decisions, files, interfaces and the test list. The code is written test-first right after this
> document and committed task by task; this plan does not repeat it.

Spec: `docs/superpowers/specs/2026-10-06-multi-exchange-orders-design.md`. Builds on plan 1 (`2026-10-06-venue-foundation.md`).
Nothing here enables an exchange (`ENABLED_VENUES` stays `binance`), is deployed, or places a real order.

## What was verified, and against what

| Fact | Source |
|---|---|
| Base URL `https://api.mexc.com`; header `X-MEXC-APIKEY`; signature is HMAC-SHA256 as lowercase hex over the exact query string (params plus `timestamp`), appended as `&signature=`; parameters travel in the query string for POST too; values are `encodeURIComponent`-ed and `(` `)` become `%28` `%29` | MEXC's official demo repo `mexcdevelop/mexc-api-demo` (`node.js/common/src/http/APIbase.js`, `helpers/utils.js`) |
| Endpoints: `POST /api/v3/order`, `POST /api/v3/order/test`, `GET /api/v3/order`, `DELETE /api/v3/order`, `GET /api/v3/openOrders`, `GET /api/v3/account`, `POST /api/v3/apiKeyInfo`, `GET /api/v3/myTrades` | the same repo (`clients/spot/src/rest/endpoints.js`, `examples/`) |
| Order example: `symbol=BTCUSDT side=BUY type=LIMIT quantity=0.001 price=1` (strings) | `examples/Trading/Order.js` |
| BTCUSDT rules: order types `LIMIT`, `MARKET`, `LIMIT_MAKER` (no IOC on this symbol), `baseSizePrecision 0.000001`, `quotePrecision 2`, taker commission `0.0005` | live public `GET /api/v3/exchangeInfo?symbol=BTCUSDT` |
| Errors are HTTP 400 with `{"code":10072,"msg":"Api key info invalid"}` for a bad key (not 401); `{"code":400,"msg":"api key required"}` without the header | probed live with a fake key, no credentials, no orders |

**Not verified** (MEXC's own doc pages are unreachable from this machine): the exact JSON of the `POST /api/v3/order` response, of `GET /api/v3/order`, and of `POST /api/v3/apiKeyInfo`. The adapter therefore treats the order response as "an order id, nothing more", asks the exchange for the order's real state afterwards, parses everything defensively, and fails closed when a field it needs is missing. The first live order is the owner's tiny, watched verification.

## Decisions

1. **An order that was never sent is a definitive failure.** New `OrderNotSentError` (in `venues/venue.ts`): pre-send refusals (size below the exchange step, rules unavailable) classify as `definitive`, so they never count toward the daily limit. HTTP errors keep `classifyHttpError`.
2. **Every HTTP call has a timeout** (10 s, `AbortSignal.timeout`): a hung exchange becomes an *unconfirmed* error rather than a hung request. Non-2xx throws `... -> HTTP <status>: <body>` so the shared classifier works.
3. **Quantity is floored to the exchange's step** (never rounded up past the balance), from the symbol's public `exchangeInfo`, cached. Rules unavailable means the order is not sent.
4. **Idempotence help:** the order's own id is sent as `newClientOrderId`. If the place call ends *unconfirmed*, one lookup by `origClientOrderId` tries to resolve it. A wrong parameter name only means the lookup fails and the order stays *unconfirmed* (safe).
5. **After a successful place, the adapter asks for the order's state** (up to 3 tries, 300 ms apart). If that fails the order is returned `submitted` with the exchange's id, never as failed (it exists).
6. **Auth failure circuit breaker** trips on HTTP 401/403 or body code `10072` (and pauses signed calls 60 s), like Binance.
7. **Key validation** (`validateKey`): `GET /api/v3/account` (must be `canTrade` with `SPOT` permission) and a best-effort `POST /api/v3/apiKeyInfo`. Because that response shape is unverified, the parser only *rejects* on an unambiguous signal (a property named like `withdraw` that is `true`, or a permission string containing `WITHDRAW`); otherwise the key is stored with `withdrawalsUnknown: true` and the owner must tick that it is trade-only and IP-restricted.
8. **Credentials per exchange.** `CredentialsService` takes the `VenueRegistry` and is keyed by exchange: `status(id)`, `statusAll()`, `connect(id, body, ip)`, `disconnect(id, ip)`, boot-time load for every exchange that has an adapter. Per-exchange shape checks (`credentialShape`). Connecting is allowed for an exchange whose orders are not enabled (read-only verification); the status says `ordersEnabled`.
9. **Settings API:** `GET /api/settings/exchanges`, `GET|PUT|DELETE /api/settings/exchanges/:id`; the existing `/api/settings/exchange` keeps working for Binance; a `baseUrl` is still rejected (400).

## Tasks

1. `venues/venue.ts`: `OrderNotSentError`, `VenueCredentials`, optional `configureCredentials` / `clearCredentials` / `validateKey` on the contract; `venues/http.ts`: `venueFetch`. Binance strategy gains `configureCredentials` / `clearCredentials`.
2. `venues/mexc/mexc-signing.ts` + spec (cross-checked against an independent HMAC implementation).
3. `venues/mexc/mexc-venue.ts` + spec with a stubbed fetch: place market and limit, floor to step, rules missing, unconfirmed then resolved, unconfirmed unresolved, settle failure returns `submitted`, 4xx definitive, auth breaker, key validation (ok, cannot trade, withdraw signal, unknown), balances, error classification.
4. `settings/credential-shape.ts` + spec; `KeyPermissions` gains `withdrawalsUnknown?`.
5. `CredentialsService` per exchange + spec updates; `SettingsController` routes + spec.
6. Register `MexcVenue` in `ExecutionModule`; full gates; boot smoke test on spare ports (a MEXC order with no key is 400 not enabled; with `ENABLED_VENUES=mexc` it is 409 not connected).
