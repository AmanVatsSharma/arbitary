# KuCoin adapter (plan 3)

> Compact plan: verified facts, decisions, test list. The code is written test-first right after and committed.

Spec: `docs/superpowers/specs/2026-10-06-multi-exchange-orders-design.md`. Builds on plans 1 and 2. Does not enable KuCoin,
connect any key, deploy, or place a real order.

## Verified, and against what

| Fact | Source |
|---|---|
| Base URL `https://api.kucoin.com`. Headers `KC-API-KEY`, `KC-API-PASSPHRASE`, `KC-API-TIMESTAMP` (ms), `KC-API-SIGN`, `KC-API-KEY-VERSION: 3`. The passphrase header is `base64(HMAC-SHA256(secret, passphrase))`. The signature is `base64(HMAC-SHA256(secret, timestamp + METHOD + path[?query] + body))`, body being the exact JSON sent. | KuCoin's official `kucoin-universal-sdk` (`sdk/golang/internal/infra/default_signer.go`, `example/example_sign.go`, `sdk/java/.../KcSigner.java`) |
| Endpoints and fields: `POST /api/v1/hf/orders` (body `clientOid`, `side`, `symbol`, `type` limit or market, `price`, `size`, `timeInForce` GTC/GTT/IOC/FOK; answer `orderId`, `clientOid`); `POST /api/v1/hf/orders/test`; `GET /api/v1/hf/orders/{orderId}?symbol=` and `GET /api/v1/hf/orders/client-order/{clientOid}?symbol=` (`dealSize`, `dealFunds`, `fee`, `feeCurrency`, `active`, `cancelExist`, `size`, `price`...); `DELETE /api/v1/hf/orders/{orderId}?symbol=`; `GET /api/v1/hf/orders/active?symbol=`; `GET /api/v1/accounts?type=` (`currency`, `type`, `balance`, `available`, `holds`); `GET /api/v2/symbols/{symbol}` (`baseIncrement`, `priceIncrement`, `baseMinSize`, `enableTrading`); `GET /api/v1/user/api-key` (`permission`, `ipWhitelist`, `isMaster`) | the same repo's OpenAPI specs, `spec/rest/api/openapi-spot-order.json`, `openapi-account-account.json`, `openapi-spot-market.json` |
| Key permissions are `General, Spot, Margin, Futures, InnerTransfer, Transfer, Earn` | same spec (`permission` field). KuCoin's own page defining each is not reachable from here, so **`Transfer` is treated as "can withdraw"**: the conservative reading. |

**Not verified:** the exact HTTP status and body for refusals (KuCoin documents `code: "200000"` as success and 4xx/5xx with a string `code` otherwise; a refusal answered with HTTP 200 and another code is treated as definitive), and whether the owner's funds sit in the Spot HF account. The adapter uses the current HF order API only; funds in the classic spot "trade" account are not orderable through it, and the connection note says so.

## Decisions

1. **HF order API only** (the spec marks the classic one "Old"). Balances shown are the `trade_hf` account's.
2. **Our order id is the `clientOid`** (letters, digits, underscore, at most 40 characters). An unconfirmed placement is looked up by it.
3. **A non-`200000` code in a 2xx answer is a definitive refusal**, reported as `HTTP 400` so the shared classifier reads it.
4. **Quantity** is floored to `baseIncrement`, the price rounded to `priceIncrement` (any increment, not just powers of ten), and `baseMinSize` and `enableTrading` are enforced before sending (not sent, definitive). Symbol `BTCUSDT` maps to `BTC-USDT` (USDT-quoted only, already enforced by the order parser).
5. **Fill and fee come from the order itself** (`dealSize`, `dealFunds`, `fee`, `feeCurrency`); no second call.
6. **Key check:** `GET /api/v1/user/api-key`. `Spot` must be present; `Transfer` rejects the key; the IP allowlist is read (non-empty means restricted). Withdrawal permission is therefore **known** for KuCoin (`withdrawalsUnknown: false`), so no tick is needed. A `notes` list on the result tells the owner when the HF account is not opened.
7. Auth circuit breaker on HTTP 401/403 or codes `400003` to `400006`.

## Tasks

1. `venues/kucoin/kucoin-signing.ts` + spec (values computed with Python and OpenSSL).
2. `venues/kucoin/kucoin-venue.ts` + spec on a stubbed network.
3. `KeyPermissions.notes`, shown by `CredentialsService`; register `KucoinVenue`; gates; boot smoke.
