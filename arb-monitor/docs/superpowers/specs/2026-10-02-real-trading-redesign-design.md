# Real-orders-only trading, client keys in DB, and professional UI — design

Date: 2026-10-02 · Status: approved by owner in conversation, pending written-spec review
Tracking: bead `arbitary-k75` (related: `arbitary-f6j` auth, `arbitary-08t` fake price oracle, `arbitary-3ot` stats ledger)

## 1. Goal

Turn the deployed arb-monitor (https://arbitary.vedpragya.com) into a serious, real-money Binance trading dashboard:

1. Every order is a real Binance **mainnet** order. No fake, simulated, mislabelled or testnet order can be created, and no number on screen is invented.
2. The client connects **his own Binance API keys** from a Settings screen; keys are stored **encrypted in Postgres**.
3. The UI is professional and sober: icons only (no emoji), modern dark "institutional terminal" look.
4. The dashboard is **open to anyone, with no login** (owner decision, 2026-10-02).

## 2. Decisions already made (owner)

| Topic | Decision |
|---|---|
| Access | Fully open: no login anywhere, including order placement and key entry. Owner was warned that anyone can then trade with the client's account and replace his keys. |
| Limits | Order limits exist and are **editable in Settings**. They are a fat-finger guard, **not** abuse protection (anyone can raise them). The UI must say so. |
| Key policy | Reject keys that have **withdrawal enabled**; warn (do not block) if the key is not IP-restricted to the server. |
| Defaults | Symbol allowlist `BTCUSDT`; max **$250 per order**; max **$1,000 per day**. |
| Key source | The database is the only source of keys. `BINANCE_API_KEY/SECRET/BASE_URL` env vars are ignored/removed. |
| Venues | Binance is the only execution venue. OKX/KuCoin/MEXC stay quote-only. |
| Dual-Leg / Auto-trade | Dual-Leg Execution is removed. Auto-trade is hidden until a second executing venue exists. |
| Commits | Nothing is committed unless the owner asks (CLAUDE.md policy). |

## 3. Non-goals

Multiple clients/tenants, per-user login, withdrawals, margin/futures, execution on OKX/KuCoin/MEXC, key rotation tooling, auto-trading.

## 4. Backend

### 4.1 Real-orders-only enforcement
- `BinanceExecutionStrategy`: base URL is the constant `https://api.binance.com`. Remove the `BINANCE_BASE_URL` read and the `baseUrl` field of the config endpoint (a request carrying `baseUrl` → 400).
- Orders take an explicit `symbol` validated against the allowlist. `exchange`, if sent, must equal `binance`, otherwise 400. Stop deriving a symbol from the display `route` string (`normaliseSymbol` is deleted).
- Results are stamped from Binance's response only. An order is `placed` only if Binance returns an `orderId`; `filled` only from Binance's `executedQty`/fills. No optimistic local state.
- No keys connected, no DB, or no master key → order endpoints return **409** `exchange_not_connected` (fail closed). There is no silent fallback.
- `PortfolioService`: delete the hard-coded price table (`BTC 105000 …`). Value balances from Binance public `GET /api/v3/ticker/price` (5 s cache). Assets with no USDT market are returned unvalued (`valueUsd: null`), never guessed.
- `TradesController.getStats/getReport`: derive from the persisted fill ledger (`arb_fills`). Audit every KPI the UI shows; anything that cannot be sourced from Binance, the live feed, or the ledger is removed rather than faked.

### 4.2 Credentials and settings in the database

Tables (idempotent migration in `DatabaseService`, same style as existing `arb_*`):

```sql
CREATE TABLE IF NOT EXISTS arb_credentials (
  exchange        TEXT PRIMARY KEY,             -- 'binance'
  api_key_enc     BYTEA NOT NULL,               -- iv(12) || tag(16) || ciphertext
  api_secret_enc  BYTEA NOT NULL,
  key_hint        TEXT  NOT NULL,               -- last 4 chars of the API key
  master_key_id   TEXT  NOT NULL,               -- first 8 hex of SHA-256(master key)
  permissions     JSONB NOT NULL,               -- spotTrading, withdrawalsEnabled, ipRestricted
  verified_at     TIMESTAMPTZ NOT NULL,
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS arb_settings (
  key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE TABLE IF NOT EXISTS arb_audit_log (
  id BIGSERIAL PRIMARY KEY, at TIMESTAMPTZ NOT NULL DEFAULT now(),
  ip TEXT, action TEXT NOT NULL, outcome TEXT NOT NULL, detail JSONB   -- never contains secrets
);
ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS notional_usd NUMERIC;
```

Encryption (`CredentialVault`, `node:crypto`):
- AES-256-GCM, random 12-byte IV per value, AAD = `arb-credentials:binance:v1`.
- Master key: `ARB_MASTER_KEY` = 32 random bytes, base64, server environment only (never in repo, DB, logs or chat). Missing/invalid → saving keys is refused; there is no plaintext fallback.
- `master_key_id` detects a changed master key and yields a clear error ("stored keys were encrypted with a different master key; re-enter them").
- Decrypted only in process memory; loaded on boot and on save; never logged, echoed, or put in error messages.

API (all under `/api`):

| Method | Path | Behaviour |
|---|---|---|
| GET | `/settings/exchange` | `{connected, keyHint, verifiedAt, permissions}`; never the secret or full key |
| PUT | `/settings/exchange` `{apiKey, apiSecret}` | Validate against Binance **before** saving (below); store encrypted; hot-swap into the strategy; clear the 60 s auth circuit breaker |
| DELETE | `/settings/exchange` | Delete the row and clear in-memory credentials |
| GET/PUT | `/settings/limits` | `{symbols[], maxOrderUsd, maxDailyUsd}` in `arb_settings`, validated (positive, finite, symbols match `^[A-Z0-9]{5,20}$`) |
| GET | `/settings/audit` | Last 20 settings changes (time, IP, action, outcome) so the client can spot a swapped key |
| — | `POST /execution/config` | **Removed** (replaced by `PUT /settings/exchange`) |

Validation on `PUT /settings/exchange` (signed requests, `recvWindow` 5000):
1. `GET /api/v3/account` → must succeed and `canTrade === true`.
2. `GET /sapi/v1/account/apiRestrictions` → reject with 422 if `enableWithdrawals` is true; capture `ipRestrict` (warn if false).
Errors map to: 400 malformed, 422 policy or key rejected (`withdrawals_enabled`, `cannot_trade`, `binance_rejected` — 422 rather than 401/403, because the app has no login and 401 would be misleading), 502 Binance unreachable, 503 no DB or no master key. All errors carry a machine-readable `code` and a human `message`.

### 4.3 Order guardrails

One choke point: `ExecutionService.placeOrder` runs `GuardrailService.check` before `strategy.execute`. `TradesController` and `ExecutionController` both go through it, so no path bypasses it (today nothing calls `RiskService.checkOrder`).

Checks, in order: symbol in allowlist → size/price finite and positive → notional (size × limit price, or live best ask/bid for market orders; **no reference price → reject**) ≤ `maxOrderUsd` → today's accepted notional + this order ≤ `maxDailyUsd`. Violations return 422 with the rule that failed. Every attempt (accepted or rejected) is written to `arb_audit_log` with the client IP from `X-Forwarded-For`.

Open piece for the owner to write: `dailyWindowStart(now: Date): Date` — calendar day (UTC) vs rolling 24 h defines what "per day" means. The service calls it; the policy lives in that one function.

## 5. Frontend

### 5.1 Visual language
- Dark neutral flat panels, 1 px hairline borders, no glass/glow/gradients. One steel-blue accent for focus/active. Green/red only for buy/sell and gain/loss; amber only for warnings. Binance yellow remains only as an exchange marker.
- Inter (UI) + JetBrains Mono with `font-variant-numeric: tabular-nums` for every price/quantity, right-aligned. Orbitron removed. Fonts self-hosted via `@fontsource-variable/*` (no runtime Google Fonts request).
- Icons: `lucide-react`, 16 px, one stroke width. **Zero emoji**; `→ ★ ● ▸` replaced by icons or labelled badges (`BEST`, status dot + text). A unit test scans `src` for emoji ranges and fails the build on a match.
- Copy is precise and neutral ("Real order — executes on Binance"). No "alpha", no gamer language.

### 5.2 Information architecture
One sidebar, one entry per real route: Overview `/`, Quotes `/dashboard/quotes`, Trade `/trade`, Analytics `/analytics`, Risk `/risk`, System `/system`, Settings `/system/settings`. The inline tab bar and the duplicate sidebar links are removed. Header shows connection state and the connected key hint (`…A1b2`).

### 5.3 Screens
- **Settings**: (a) *Binance connection* — API key + secret (write-only), Validate & save, permission checklist (spot trading ✓, withdrawals disabled ✓, IP restriction ✓/warning), Disconnect, and the recommendation to restrict the key to `145.223.22.72`; (b) *Order limits* — symbols, per-order and per-day USD, with the note "These limits protect against mistakes. This dashboard has no login, so they do not stop a malicious visitor."; (c) *Recent changes* from the audit log.
- **Trade**: Binance-only order form → **Review real order** dialog (symbol, side, type, quantity, estimated notional, "executes on Binance mainnet") → result from Binance (order ID, status, fills). Dual-Leg panel and Auto-trade panel removed from the UI.
- **Account/Orders**: balances valued with real prices; unvalued assets shown as "no USDT market".
- Empty states are explicit ("No Binance account connected. Connect it in Settings.").

### 5.4 Build
Add `arb-monitor-ui/package.json` declaring next 15.5, react 19, react-dom 19, lucide-react, the two fontsource packages, typescript ~5.9 and type packages, so the UI builds from the repo (replacing the scratch-dir recipe in CLAUDE.md).

## 6. Testing (no real order is ever sent during development)

Unit tests (jest; add `jest.backend.config.js` so `src/**/*.spec.ts` run without the inline JSON config):
- `CredentialVault`: round-trip, tamper detection (flip one byte → throws), wrong master key id → clear error, missing master key → refuses.
- Credentials service: responses/logs/errors never contain the secret or full key.
- Guardrails: allowlist, per-order cap, daily cap with the window function, missing reference price → reject, non-Binance exchange → 400.
- Binance signing against Binance's documented HMAC-SHA256 example.
- Key validation with stubbed HTTP responses (withdrawals enabled → 422; cannot trade → 422; IP unrestricted → warning). Stubs exist **only in spec files**; app code has no mock/paper/testnet path.
- Emoji guard over `arb-monitor-ui/src`.
- Fix the stale `pnl-calculator.service.spec.ts` (provide `DatabaseService`).

Other: backend `tsc` clean; `eslint src` not worse than baseline; UI `tsc` + `next build`; Playwright screenshots of Overview, Trade (review dialog), Settings at desktop and mobile widths.

## 7. Rollout

1. Build and test locally; review screenshots.
2. On the server: back up `api/.env`; generate `ARB_MASTER_KEY` on the server and append it; remove `BINANCE_*` lines; deploy API and UI with the existing procedure (CLAUDE.md), keeping loopback binding and the nginx site (no basic auth, rate limits stay).
3. After deploy the app is mainnet-only with **no keys connected**. The client enters his keys in Settings. The assistant never enters keys or places orders.
4. Rollback: swap back `dist-temp.bak-<ts>` and restart `arb-monitor-api` (new tables are additive and harmless).
5. Update CLAUDE.md; update/close beads `arbitary-08t`, `arbitary-3ot`, hygiene bead.

## 8. Risks and honest notes

- Open access + real keys means anyone who opens the page can place real orders on the client's account (within the editable limits) and can replace or disconnect his keys. Limits and the audit log reduce accidents and aid detection; they do not prevent abuse. Restricting the Binance key to the server IP and disabling withdrawals bounds the damage. Re-enabling a login remains one nginx change away (bead `arbitary-f6j`).
- A visitor can swap the stored keys for their own; the header key hint and the "Recent changes" list exist so the client notices.
- Encrypted keys and the master key live on the same server; this protects against DB-only leaks, not against full server compromise.
- If Postgres is down, trading is disabled (fail closed) — credentials cannot be loaded.
- Removing the testnet path means the first order ever placed is a real one.
