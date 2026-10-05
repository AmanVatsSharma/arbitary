# OKX adapter (plan 4)

> Compact plan: provenance, decisions, test list. The code was written test-first and committed with this note.

Spec: `docs/superpowers/specs/2026-10-06-multi-exchange-orders-design.md`. Does not enable OKX, connect a key, deploy, or place a real order.

## Provenance: read this first

`okx.com` and its documentation are **not reachable from this machine** (connection refused, both from the shell and from the
fetch tool). Everything below was therefore taken from **CCXT's OKX implementation** (`ccxt/ccxt`, `ts/src/okx.ts`, a widely
used third-party library that talks to OKX in production), **not from OKX's own pages**. Treat it as one notch less certain
than MEXC and KuCoin, whose facts came from the exchanges' own code and specs. The first live order is the real check.

| Fact (as implemented by CCXT) | Where |
|---|---|
| Headers `OK-ACCESS-KEY`, `OK-ACCESS-SIGN`, `OK-ACCESS-TIMESTAMP`, `OK-ACCESS-PASSPHRASE` (the passphrase as typed). Timestamp is ISO-8601 with milliseconds, UTC. Signature is `base64(HMAC-SHA256(secret, timestamp + METHOD + path[?query] + body))`. | `sign()` |
| Spot order `POST /api/v5/trade/order` with `instId` (BTC-USDT), `tdMode: "cash"`, `side`, `ordType` (market or limit), `sz`, `px`, `clOrdId`; for market orders `tgtCcy: "base_ccy"` makes `sz` base units (OKX's default for a market buy is the quote amount). The result row carries `ordId`, `clOrdId`, `sCode`, `sMsg`; a refusal has `sCode` other than `0`. | `createOrderRequest`, `parseOrder` samples |
| Order state row: `state` (`live`, `partially_filled`, `filled`, `canceled`, `mmp_canceled`), `accFillSz`, `avgPx`, `fee` (negative when charged), `feeCcy`, `sz`, `px`, `ordType`, `side`, `cTime`, `uTime`, `instId` | `parseOrder` samples |
| `GET /api/v5/account/config` returns `perm` such as `read_only,withdraw,trade` and `ip` (the allowlist) | `fetchAccounts` sample |
| Instrument rules `lotSz`, `minSz`, `tickSz`, `state` from `GET /api/v5/public/instruments?instType=SPOT&instId=` | market parsing sample |
| Success is top-level `code: "0"`; a failed order has `code: "1"` with the reason in `data[0].sCode` and `sMsg` | `handleErrors` sample |

**Not verified at all:** the exact HTTP statuses, `cancel-order`, `orders-pending` and `account/balance` shapes (standard OKX v5
shapes, implemented defensively), and the meaning of the four "ambiguous" top-level codes below (`50001`, `50004`, `50013`,
`50026`: service unavailable, timeout, busy, system error, from memory). They are classed **unconfirmed** on purpose: if wrong, the
cost is a daily-limit entry and a "check OKX" message, never a silent loss.

## Decisions

1. `clOrdId` is our order id with everything but letters and digits removed (OKX allows 32 alphanumerics): `ord_17..._ab3de` becomes `ord17...ab3de`. An unconfirmed placement is looked up by it.
2. A refusal (`sCode` other than `0`, or a top-level code outside the ambiguous set) is reported as `HTTP 400` so the shared classifier calls it definitive. The ambiguous set and any 5xx/timeout stay unconfirmed.
3. Size is floored to `lotSz`, price rounded to `tickSz`; `minSz` and `state: live` are enforced before sending (not sent, definitive).
4. Fee is `abs(fee)` (OKX reports a charge as negative) in `feeCcy`; fill and fee come from the order row.
5. Key check reads `account/config`: `trade` is required, `withdraw` rejects the key, a non-empty `ip` means restricted. Withdrawal permission is therefore known (`withdrawalsUnknown: false`).
6. Auth circuit breaker on HTTP 401/403 or codes `50100` to `50119`.
7. A key without its passphrase is "not configured".
