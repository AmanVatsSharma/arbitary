# Backend: real-orders-only, encrypted client keys, guardrails — Implementation Plan (Plan 1 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Project rules that override the skills:** track work in `bd` (not TodoWrite); **do not commit or push unless the owner asks** (CLAUDE.md) — every task ends with a *Checkpoint* (tests + `tsc`), not a commit; do not spawn sub-agents unless the owner asks, so this plan is executed inline.

**Goal:** Make every order a real Binance mainnet order, let the client store his own Binance API keys encrypted in Postgres via a Settings API, and put every order through one guardrail choke point — with no invented numbers left in the backend.

**Architecture:** A new `SettingsCoreModule` (vault, audit, limits, key validator, credentials repository) is imported by `ExecutionModule`, which owns the single order choke point (`ExecutionService.placeOrder`: parse → connected? → guardrails → Binance → persist → audit). A `SettingsModule` (controller + `CredentialsService`) imports `ExecutionModule` to hot-swap credentials into `BinanceExecutionStrategy`. No cycles: `Settings → Execution → SettingsCore`.

**Tech Stack:** NestJS 11, TypeScript (backend `strict:false`), `pg`, `node:crypto` (AES-256-GCM, HMAC-SHA256), Jest 30 + ts-jest, Binance Spot REST.

**Spec:** `docs/superpowers/specs/2026-10-02-real-trading-redesign-design.md`
**Out of scope here (later plans):** UI redesign + Settings screen (Plan 2); server rollout, `ARB_MASTER_KEY` provisioning, SQL dry-run on the server (Plan 3). **Do not deploy Plan 1 alone** — the old Settings page and Dual-Leg panel stop working by design until Plan 2.

**Conventions for every command below:** run from `arb-monitor/` (the Nx workspace root). Test runner: `npx jest -c jest.backend.config.js <path> [-t "name"]`. Type check: `npx tsc -p tsconfig.build.json --noEmit` (expected: no output). No real order is ever sent: unit tests use stubs that live **only in spec files**; the app has no mock path.

**Deviations from the spec (decided while planning, from reading the code):**
1. Binance rejecting a key returns **422** `binance_rejected` (not 401/403): the app has no login, so 401 semantics are misleading.
2. `exchange` + `symbol` fix is bigger than the spec described: today `ExecutionService.placeOrder` never copies `route`, so *every* order silently becomes `BTCUSDT` on Binance regardless of what the UI says.
3. Added: ambiguous order failures (timeouts / 5xx) are stored as status `unknown` **with** their notional, so the daily limit never undercounts an order that may exist on Binance.
4. Added: the market-order `avgFillPrice` bug (`price` is `"0"` for market orders) is fixed using `cummulativeQuoteQty / executedQty`.
5. Added: dead dual-leg code (`AutoTradeService.executeArbTrade`, `TradeExecutorService.executeTrade/executeArbTrade`) is deleted — it can only create fake arbitrage (both legs hit one Binance account). Neither is reachable over HTTP today.
6. Added: `ReportingService.getSessionStats()` and `TradesController.getStats()` both invent `startingBalance: 100_000`, `openPositions: 0`, `dailyPnl = totalPnl`; both now use one honest pure function.

---

## File map

**Create**
| File | Responsibility |
|---|---|
| `jest.backend.config.js` | Runs `src/**/*.spec.ts` (nx/root jest never saw them) |
| `src/app/execution/binance-constants.ts` | The one fixed mainnet base URL |
| `src/app/execution/binance-signing.ts` | Pure HMAC signing + signed-query builder |
| `src/app/execution/daily-window.ts` | `dailyWindowStart()` — the owner's "what is a day" policy, one function |
| `src/app/execution/guardrail.ts` | Pure `evaluateOrder()` (symbol allowlist, per-order cap, daily cap) |
| `src/app/execution/guardrail.service.ts` | Loads limits, reference price, today's total; calls `evaluateOrder` |
| `src/app/execution/order-request.ts` | Pure request parsing/validation (`exchange` must be `binance`, explicit `symbol`) |
| `src/app/settings/credential-vault.ts` | AES-256-GCM encrypt/decrypt with `ARB_MASTER_KEY` |
| `src/app/settings/limits.ts` | `OrderLimits` type, defaults, `parseLimits()` |
| `src/app/settings/limits.service.ts` | Read/write limits in `arb_settings` |
| `src/app/settings/audit.service.ts` | `arb_audit_log` writer/reader, `sanitizeDetail`, `maskIp` |
| `src/app/settings/client-ip.ts` | Real client IP from proxy headers |
| `src/app/settings/credentials.repository.ts` | SQL for `arb_credentials` |
| `src/app/settings/exchange-key-validator.ts` | Validates a key against Binance; rejects withdraw-enabled keys |
| `src/app/settings/credentials.service.ts` | connect / status / disconnect / load-on-boot |
| `src/app/settings/settings.controller.ts` | `/settings/exchange`, `/settings/limits`, `/settings/audit` |
| `src/app/settings/settings-core.module.ts` | Providers without execution dependency |
| `src/app/settings/settings.module.ts` | Controller + `CredentialsService` |
| `src/app/reporting/session-stats.ts` | Pure honest `buildSessionStats()` |
| `src/app/portfolio/price.service.ts` | Real Binance public prices (5 s cache) |
| `*.spec.ts` next to each of the above | Tests |

**Modify:** `src/app/database/database.service.ts`, `src/app/execution/{binance-execution.strategy,execution.strategy,execution.service,execution.controller,execution.module}.ts`, `src/app/trades/trades.controller.ts`, `src/app/portfolio/{portfolio.service,portfolio.controller,portfolio.module}.ts`, `src/app/reporting/{reporting.service,reporting.controller}.ts`, `src/app/auto-trade/{auto-trade.service,auto-trade.module}.ts`, `src/app/trade-executor/{trade-executor.service,trade-executor.module}.ts`, `src/app/app.module.ts`, `src/app/pnl-calculator/pnl-calculator.service.spec.ts`, `shared-types/src/lib/trading-types.ts` (+ rebuild `dist/`), `.env.example`, `arb-monitor-ui/src/components/OrderPanel.tsx` (2-line compat patch only).

---

### Task 1: Make the backend specs runnable and green

**Files:**
- Create: `jest.backend.config.js`
- Modify: `src/app/pnl-calculator/pnl-calculator.service.spec.ts:1-12`

- [ ] **Step 1: Create the jest config**

```js
// jest.backend.config.js
// `nx test` and the root jest.config.ts never see src/**; this config does.
// It must use tsconfig.build.json: TypeScript 6 no longer auto-loads @types/*,
// and that file lists "types": ["jest"].
module.exports = {
  testEnvironment: 'node',
  testMatch: ['<rootDir>/src/**/*.spec.ts'],
  transform: {
    '^.+[.]ts$': ['ts-jest', { tsconfig: 'tsconfig.build.json' }],
  },
};
```

- [ ] **Step 2: Run the suite; confirm the known baseline failure**

Run: `npx jest -c jest.backend.config.js 2>&1 | grep -E "^(PASS|FAIL|Tests:|Test Suites:)"`
Expected: `FAIL src/app/pnl-calculator/pnl-calculator.service.spec.ts`, `Tests: 7 failed, 29 passed`.

- [ ] **Step 3: Fix the stale spec (it never provided `DatabaseService`)**

Replace the first 12 lines of `src/app/pnl-calculator/pnl-calculator.service.spec.ts` (imports through the `beforeEach` that builds the module) so the file starts:

```ts
import { Test, TestingModule } from '@nestjs/testing';
import { PnLCalculatorService } from './pnl-calculator.service';
import { DatabaseService } from '../database/database.service';

describe('PnLCalculatorService', () => {
  let service: PnLCalculatorService;

  beforeEach(async () => {
    const module = await Test.createTestingModule({
      providers: [
        PnLCalculatorService,
        // Spec-only stand-in: persistence needs Postgres; these tests are about the maths.
        {
          provide: DatabaseService,
          useValue: { isReady: false, savePnlReport: jest.fn(), loadPnlReports: jest.fn() },
        },
      ],
    }).compile();

    service = module.get(PnLCalculatorService);
  });
```
(Leave everything after `service = module.get(PnLCalculatorService); });` unchanged.)

- [ ] **Step 4: Run again**

Run: `npx jest -c jest.backend.config.js 2>&1 | grep -E "^(PASS|FAIL|Tests:|Test Suites:)"`
Expected: `Tests: 36 passed, 36 total`, `Test Suites: 8 passed`.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 2: Additive shared types

**Files:**
- Modify: `shared-types/src/lib/trading-types.ts` (`Order` ~L21-45, `ExchangeBalance` ~L96-102)

- [ ] **Step 1: Add `symbol` to `Order`** — in `interface Order`, directly after the `route?: string;` line (end of the interface) add:

```ts
  /** Exact Binance spot symbol this order trades (e.g. BTCUSDT). */
  symbol?: string;
```

- [ ] **Step 2: Add `unvaluedAssets` to `ExchangeBalance`** — directly after `updatedAt: string;` inside `interface ExchangeBalance` add:

```ts
  /** Assets held but not valued because no USDT market price exists. Never guessed. */
  unvaluedAssets?: string[];
```

- [ ] **Step 3: Rebuild the dist the backend resolves types from**

Run (from `arb-monitor/shared-types/`): `npx tsc src/index.ts --ignoreConfig --outDir dist/shared-types/src --declaration --module commonjs --target es2015 --esModuleInterop --skipLibCheck`
Then: `grep -c "symbol?: string" dist/shared-types/src/lib/trading-types.d.ts` → Expected `1`.

- [ ] **Step 4: Checkpoint** — from `arb-monitor/`: `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 3: Fixed mainnet URL and pure request signing

**Files:**
- Create: `src/app/execution/binance-constants.ts`, `src/app/execution/binance-signing.ts`
- Test: `src/app/execution/binance-signing.spec.ts`

- [ ] **Step 1: Independently verify the documented signature** (so the test's expected value does not rest on memory)

Run:
```bash
echo -n "symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559" | openssl dgst -sha256 -hmac "NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j"
```
Expected: `c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71`. If it differs, use openssl's output as `DOC_SIGNATURE` below (openssl is an independent HMAC implementation).

- [ ] **Step 2: Write the failing test**

```ts
// src/app/execution/binance-signing.spec.ts
import { buildSignedQuery, signQuery } from './binance-signing';

// Example from Binance's public API docs (signed POST /api/v3/order).
const DOC_SECRET = 'NhqPtmdSJYdKjVHjA7PZj4Mge3R5YNiP1e3UZjInClVN65XAbvqqM6A7H5fATj0j';
const DOC_QUERY =
  'symbol=LTCBTC&side=BUY&type=LIMIT&timeInForce=GTC&quantity=1&price=0.1&recvWindow=5000&timestamp=1499827319559';
const DOC_SIGNATURE = 'c8db56825ae71d6d79447849e617115f4a920fa2acdcab2b053c4b2838bd6b71';

describe('binance-signing', () => {
  it('reproduces the signature published in the Binance documentation', () => {
    expect(signQuery(DOC_SECRET, DOC_QUERY)).toBe(DOC_SIGNATURE);
  });

  it('injects recvWindow and timestamp, then signs the exact query string', () => {
    const signed = buildSignedQuery('secret', { symbol: 'BTCUSDT', side: 'BUY' }, 1700000000000);
    const [query, signature] = signed.split('&signature=');
    expect(query).toBe('recvWindow=5000&symbol=BTCUSDT&side=BUY&timestamp=1700000000000');
    expect(signature).toBe(signQuery('secret', query));
    expect(signature).toMatch(/^[0-9a-f]{64}$/);
  });

  it('lets a caller override recvWindow but never the timestamp', () => {
    const signed = buildSignedQuery('secret', { recvWindow: '1000', timestamp: '1' }, 1700000000000);
    expect(signed).toContain('recvWindow=1000');
    expect(signed).toContain('timestamp=1700000000000');
    expect(signed).not.toContain('timestamp=1&');
  });

  it('never leaks the secret into the signed query', () => {
    const signed = buildSignedQuery('super-secret-value', { symbol: 'BTCUSDT' }, 1700000000000);
    expect(signed).not.toContain('super-secret-value');
  });
});
```

- [ ] **Step 3: Run it to see it fail**

Run: `npx jest -c jest.backend.config.js src/app/execution/binance-signing.spec.ts`
Expected: FAIL — `Cannot find module './binance-signing'`.

- [ ] **Step 4: Implement**

```ts
// src/app/execution/binance-constants.ts
/** Binance Spot REST endpoint. Fixed on purpose: there is no testnet or override path. */
export const BINANCE_BASE_URL = 'https://api.binance.com';
```

```ts
// src/app/execution/binance-signing.ts
import { createHmac } from 'node:crypto';

/** HMAC-SHA256 (hex) over the exact query string, as Binance expects. */
export function signQuery(secret: string, query: string): string {
  return createHmac('sha256', secret).update(query).digest('hex');
}

/**
 * Builds `<query>&signature=<hex>` with `recvWindow` (default 5000) and `timestamp`
 * injected so every signed call site is compliant. The timestamp cannot be overridden.
 */
export function buildSignedQuery(
  secret: string,
  params: Record<string, string>,
  now: number = Date.now(),
): string {
  const query = new URLSearchParams({
    recvWindow: '5000',
    ...params,
    timestamp: String(now),
  }).toString();
  return `${query}&signature=${signQuery(secret, query)}`;
}
```

- [ ] **Step 5: Run to see it pass**

Run: `npx jest -c jest.backend.config.js src/app/execution/binance-signing.spec.ts`
Expected: `Tests: 4 passed`.

- [ ] **Step 6: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 4: CredentialVault (AES-256-GCM)

**Files:**
- Create: `src/app/settings/credential-vault.ts`
- Test: `src/app/settings/credential-vault.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/app/settings/credential-vault.spec.ts
import { randomBytes } from 'node:crypto';
import { CredentialVault, VaultError, createVaultFromEnv } from './credential-vault';

const newKey = () => randomBytes(32).toString('base64');

describe('CredentialVault', () => {
  it('round-trips a value', () => {
    const vault = new CredentialVault(newKey());
    expect(vault.decrypt(vault.encrypt('s3cret-value'))).toBe('s3cret-value');
  });

  it('uses a fresh IV, so equal plaintexts encrypt differently', () => {
    const vault = new CredentialVault(newKey());
    expect(vault.encrypt('same').equals(vault.encrypt('same'))).toBe(false);
  });

  it('does not contain the plaintext in the stored bytes', () => {
    const vault = new CredentialVault(newKey());
    const blob = vault.encrypt('PLAINTEXT-MARKER');
    expect(blob.toString('latin1')).not.toContain('PLAINTEXT-MARKER');
  });

  it('detects tampering in the IV, the tag and the body', () => {
    const vault = new CredentialVault(newKey());
    const blob = vault.encrypt('x'); // 12 IV + 16 tag + 1 body = 29 bytes
    for (const index of [0, 12, 28]) {
      const bad = Buffer.from(blob);
      bad[index] ^= 0xff;
      expect(() => vault.decrypt(bad)).toThrow(VaultError);
    }
  });

  it('cannot decrypt with a different master key', () => {
    const blob = new CredentialVault(newKey()).encrypt('x');
    expect(() => new CredentialVault(newKey()).decrypt(blob)).toThrow(VaultError);
  });

  it('rejects truncated ciphertext', () => {
    expect(() => new CredentialVault(newKey()).decrypt(Buffer.alloc(10))).toThrow(VaultError);
  });

  it('exposes a stable 8-hex key id that differs between keys', () => {
    const a = newKey();
    expect(new CredentialVault(a).keyId).toMatch(/^[0-9a-f]{8}$/);
    expect(new CredentialVault(a).keyId).toBe(new CredentialVault(a).keyId);
    expect(new CredentialVault(a).keyId).not.toBe(new CredentialVault(newKey()).keyId);
  });

  it('rejects a master key that is not 32 bytes', () => {
    expect(() => new CredentialVault(randomBytes(16).toString('base64'))).toThrow(/32 random bytes/);
  });

  it('fromEnv returns null when unset or blank, a vault when valid, and throws when malformed', () => {
    expect(CredentialVault.fromEnv(undefined)).toBeNull();
    expect(CredentialVault.fromEnv('   ')).toBeNull();
    expect(CredentialVault.fromEnv(newKey())).toBeInstanceOf(CredentialVault);
    expect(() => CredentialVault.fromEnv('not-a-valid-key')).toThrow(VaultError);
  });

  it('createVaultFromEnv never throws: malformed becomes null (storing keys disabled)', () => {
    expect(createVaultFromEnv('not-a-valid-key')).toBeNull();
    expect(createVaultFromEnv(undefined)).toBeNull();
    expect(createVaultFromEnv(newKey())).toBeInstanceOf(CredentialVault);
  });
});
```

- [ ] **Step 2: Run it to see it fail** — `npx jest -c jest.backend.config.js src/app/settings/credential-vault.spec.ts` → FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
// src/app/settings/credential-vault.ts
import { Logger } from '@nestjs/common';
import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';

/** DI token for the (nullable) vault provided by SettingsCoreModule. */
export const CREDENTIAL_VAULT = 'CREDENTIAL_VAULT';

const AAD = Buffer.from('arb-credentials:binance:v1');
const IV_LEN = 12;
const TAG_LEN = 16;

export class VaultError extends Error {
  constructor(
    readonly code: 'master_key_invalid' | 'ciphertext_invalid',
    message: string,
  ) {
    super(message);
    this.name = 'VaultError';
  }
}

/**
 * AES-256-GCM. Stored layout: iv(12) || authTag(16) || ciphertext.
 * The master key lives only in the server environment (ARB_MASTER_KEY, 32 random
 * bytes, base64) — never in the repo, the database, logs, or API responses.
 */
export class CredentialVault {
  private readonly key: Buffer;
  /** First 8 hex chars of SHA-256(master key); detects a changed master key. */
  readonly keyId: string;

  constructor(masterKeyBase64: string) {
    const key = Buffer.from(masterKeyBase64, 'base64');
    if (key.length !== 32) {
      throw new VaultError('master_key_invalid', 'ARB_MASTER_KEY must be 32 random bytes encoded as base64');
    }
    this.key = key;
    this.keyId = createHash('sha256').update(key).digest('hex').slice(0, 8);
  }

  /** Vault, or null when the variable is unset/blank. Throws if set but malformed. */
  static fromEnv(value: string | undefined): CredentialVault | null {
    if (!value || !value.trim()) return null;
    return new CredentialVault(value.trim());
  }

  encrypt(plain: string): Buffer {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(AAD);
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  decrypt(blob: Buffer): string {
    if (blob.length < IV_LEN + TAG_LEN + 1) {
      throw new VaultError('ciphertext_invalid', 'Stored credential is malformed');
    }
    const iv = blob.subarray(0, IV_LEN);
    const tag = blob.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const body = blob.subarray(IV_LEN + TAG_LEN);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAAD(AAD);
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      throw new VaultError(
        'ciphertext_invalid',
        'Stored credential failed authentication (tampered, or encrypted with a different master key)',
      );
    }
  }
}

/** Provider factory: never throws; a malformed/missing key disables key storage instead of crashing boot. */
export function createVaultFromEnv(env: string | undefined = process.env.ARB_MASTER_KEY): CredentialVault | null {
  try {
    return CredentialVault.fromEnv(env);
  } catch (err) {
    new Logger('CredentialVault').error(`${(err as Error).message} — storing exchange keys is disabled.`);
    return null;
  }
}
```

- [ ] **Step 4: Run to see it pass** — same command → all tests pass (10).

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 5: Order limits parsing and the daily-window policy

**Files:**
- Create: `src/app/settings/limits.ts`, `src/app/execution/daily-window.ts`
- Test: `src/app/settings/limits.spec.ts`, `src/app/execution/daily-window.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/app/settings/limits.spec.ts
import { DEFAULT_LIMITS, LimitsValidationError, parseLimits } from './limits';

describe('limits', () => {
  it('defaults are BTCUSDT, $250 per order, $1000 per day', () => {
    expect(DEFAULT_LIMITS).toEqual({ symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 });
  });

  it('accepts valid limits and normalises symbols (trim, uppercase, dedupe)', () => {
    expect(
      parseLimits({ symbols: [' btcusdt ', 'ETHUSDT', 'BTCUSDT'], maxOrderUsd: 100, maxDailyUsd: 500 }),
    ).toEqual({ symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 100, maxDailyUsd: 500 });
  });

  it.each([
    ['not an object', 'nope'],
    ['null', null],
    ['no symbols', { symbols: [], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['symbols not an array', { symbols: 'BTCUSDT', maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['non-USDT symbol', { symbols: ['BTCEUR'], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['symbol with a slash', { symbols: ['BTC/USDT'], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['non-string symbol', { symbols: [42], maxOrderUsd: 1, maxDailyUsd: 1 }],
    ['zero order cap', { symbols: ['BTCUSDT'], maxOrderUsd: 0, maxDailyUsd: 1 }],
    ['negative order cap', { symbols: ['BTCUSDT'], maxOrderUsd: -5, maxDailyUsd: 10 }],
    ['NaN daily cap', { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: NaN }],
    ['Infinity daily cap', { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: Infinity }],
    ['string cap', { symbols: ['BTCUSDT'], maxOrderUsd: '100', maxDailyUsd: 500 }],
    ['order cap above daily cap', { symbols: ['BTCUSDT'], maxOrderUsd: 600, maxDailyUsd: 500 }],
    ['cap above the hard ceiling', { symbols: ['BTCUSDT'], maxOrderUsd: 1, maxDailyUsd: 10_000_001 }],
  ])('rejects %s', (_label, input) => {
    expect(() => parseLimits(input)).toThrow(LimitsValidationError);
  });

  it('rejects more than 20 symbols', () => {
    const symbols = Array.from({ length: 21 }, (_, i) => `A${String(i).padStart(2, '0')}USDT`);
    expect(() => parseLimits({ symbols, maxOrderUsd: 1, maxDailyUsd: 1 })).toThrow(LimitsValidationError);
  });
});
```

```ts
// src/app/execution/daily-window.spec.ts
import { dailyWindowStart } from './daily-window';

describe('dailyWindowStart (UTC calendar day)', () => {
  it('returns 00:00 UTC of the same day', () => {
    expect(dailyWindowStart(new Date('2026-10-03T15:30:12.345Z')).toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });
  it('is stable exactly at midnight', () => {
    expect(dailyWindowStart(new Date('2026-10-03T00:00:00.000Z')).toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });
  it('stays on the same day one millisecond before midnight', () => {
    expect(dailyWindowStart(new Date('2026-10-03T23:59:59.999Z')).toISOString()).toBe('2026-10-03T00:00:00.000Z');
  });
  it('handles month and year boundaries', () => {
    expect(dailyWindowStart(new Date('2027-01-01T00:00:01Z')).toISOString()).toBe('2027-01-01T00:00:00.000Z');
  });
});
```

- [ ] **Step 2: Run both; see them fail** — `npx jest -c jest.backend.config.js src/app/settings/limits.spec.ts src/app/execution/daily-window.spec.ts` → FAIL, modules not found.

- [ ] **Step 3: Implement**

```ts
// src/app/settings/limits.ts
export interface OrderLimits {
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
}

export const DEFAULT_LIMITS: OrderLimits = {
  symbols: ['BTCUSDT'],
  maxOrderUsd: 250,
  maxDailyUsd: 1000,
};

export class LimitsValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'LimitsValidationError';
  }
}

const SYMBOL_RE = /^[A-Z0-9]{2,15}USDT$/;
const MAX_USD = 10_000_000;
const MAX_SYMBOLS = 20;

function usd(value: unknown, label: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new LimitsValidationError(`${label} must be a positive number`);
  }
  if (value > MAX_USD) {
    throw new LimitsValidationError(`${label} cannot exceed $${MAX_USD.toLocaleString('en-US')}`);
  }
  return value;
}

/** Validates untrusted input and returns normalised limits. Throws LimitsValidationError. */
export function parseLimits(input: unknown): OrderLimits {
  if (typeof input !== 'object' || input === null) {
    throw new LimitsValidationError('Limits must be an object');
  }
  const raw = input as Record<string, unknown>;
  if (!Array.isArray(raw.symbols) || raw.symbols.length === 0) {
    throw new LimitsValidationError('At least one symbol is required');
  }
  if (raw.symbols.length > MAX_SYMBOLS) {
    throw new LimitsValidationError(`At most ${MAX_SYMBOLS} symbols are allowed`);
  }
  const symbols = [
    ...new Set(
      raw.symbols.map((s) => {
        if (typeof s !== 'string') throw new LimitsValidationError('Symbols must be strings');
        const symbol = s.trim().toUpperCase();
        if (!SYMBOL_RE.test(symbol)) {
          throw new LimitsValidationError(`"${s}" is not a valid USDT-quoted symbol (example: BTCUSDT)`);
        }
        return symbol;
      }),
    ),
  ];
  const maxOrderUsd = usd(raw.maxOrderUsd, 'Max order size');
  const maxDailyUsd = usd(raw.maxDailyUsd, 'Max daily total');
  if (maxOrderUsd > maxDailyUsd) {
    throw new LimitsValidationError('Max order size cannot exceed the max daily total');
  }
  return { symbols, maxOrderUsd, maxDailyUsd };
}
```

```ts
// src/app/execution/daily-window.ts
/**
 * Start of the current "day" for the daily order limit and daily P&L.
 *
 * OWNER DECISION POINT — this is the single place that defines what "per day" means.
 * Current policy: UTC calendar day (resets at 00:00 UTC).
 * To use a rolling 24-hour window instead, return:
 *   new Date(now.getTime() - 24 * 60 * 60 * 1000)
 */
export function dailyWindowStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
```

- [ ] **Step 4: Run to see them pass** — same command → both suites pass.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 6: Pure guardrail evaluation

**Files:**
- Create: `src/app/execution/guardrail.ts`
- Test: `src/app/execution/guardrail.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/app/execution/guardrail.spec.ts
import { evaluateOrder, GuardContext, GuardInput } from './guardrail';

const limits = { symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 };
const ctx = (over: Partial<GuardContext> = {}): GuardContext => ({
  limits,
  referencePrice: 60000,
  spentTodayUsd: 0,
  ...over,
});
const market = (over: Partial<GuardInput> = {}): GuardInput => ({
  symbol: 'BTCUSDT',
  side: 'buy',
  type: 'market',
  size: 0.002,
  ...over,
});

describe('evaluateOrder', () => {
  it('allows a small market order and reports its notional', () => {
    const r = evaluateOrder(market(), ctx());
    expect(r.allowed).toBe(true);
    expect(r.violations).toEqual([]);
    expect(r.notionalUsd).toBeCloseTo(120, 6);
  });

  it('rejects a symbol that is not on the allowlist', () => {
    const r = evaluateOrder(market({ symbol: 'ETHUSDT', size: 0.01 }), ctx({ referencePrice: 3000 }));
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/not in the allowed list/);
  });

  it('rejects an order above the per-order cap', () => {
    const r = evaluateOrder(market({ size: 0.01 }), ctx()); // $600
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/per-order limit of \$250\.00/);
  });

  it('allows an order exactly at the per-order cap', () => {
    const r = evaluateOrder(market({ size: 2.5 }), ctx({ referencePrice: 100 })); // $250.00 exactly
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBe(250);
  });

  it('rejects when today\'s total would pass the daily cap', () => {
    const r = evaluateOrder(market(), ctx({ spentTodayUsd: 900 })); // 900 + 120 = 1020
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/daily limit of \$1000\.00/);
  });

  it('allows an order that lands exactly on the daily cap', () => {
    const r = evaluateOrder(market({ size: 1.2 }), ctx({ referencePrice: 100, spentTodayUsd: 880 })); // 880 + 120
    expect(r.allowed).toBe(true);
  });

  it('refuses a market order with no fresh reference price (fail closed)', () => {
    const r = evaluateOrder(market(), ctx({ referencePrice: null }));
    expect(r.allowed).toBe(false);
    expect(r.notionalUsd).toBeNull();
    expect(r.violations.join(' ')).toMatch(/No fresh reference price for BTCUSDT/);
  });

  it('prices a limit order from its limit price, not the market reference', () => {
    const r = evaluateOrder(
      { symbol: 'BTCUSDT', side: 'sell', type: 'limit', size: 0.002, limitPrice: 50000 },
      ctx({ referencePrice: null }),
    );
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(100, 6);
  });

  it('reports a single clear violation for a limit order without a price', () => {
    const r = evaluateOrder({ symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.002 }, ctx());
    expect(r.allowed).toBe(false);
    expect(r.violations).toEqual(['Limit orders need a positive price']);
  });

  it.each([0, -1, NaN, Infinity])('rejects size %p', (size) => {
    const r = evaluateOrder(market({ size }), ctx());
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/positive number/);
  });

  it('treats sells the same as buys', () => {
    expect(evaluateOrder(market({ side: 'sell', size: 0.01 }), ctx()).allowed).toBe(false);
  });

  it('reports every violation together', () => {
    const r = evaluateOrder(market({ symbol: 'ETHUSDT', size: 1 }), ctx({ referencePrice: 3000, spentTodayUsd: 999 }));
    expect(r.violations.length).toBe(3); // symbol + per-order + daily
  });
});
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js src/app/execution/guardrail.spec.ts` → FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
// src/app/execution/guardrail.ts
import type { OrderLimits } from '../settings/limits';

export interface GuardInput {
  symbol: string;
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  size: number;
  limitPrice?: number;
}

export interface GuardContext {
  limits: OrderLimits;
  /** Fresh best ask (buy) / bid (sell) for the symbol, or null when unknown. */
  referencePrice: number | null;
  /** Notional already accepted today (see dailyWindowStart). */
  spentTodayUsd: number;
}

export interface GuardResult {
  allowed: boolean;
  violations: string[];
  notionalUsd: number | null;
}

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * Pure pre-trade check. These limits are a fat-finger guard (owner decision:
 * editable in Settings), not abuse protection.
 */
export function evaluateOrder(input: GuardInput, ctx: GuardContext): GuardResult {
  const violations: string[] = [];

  if (!ctx.limits.symbols.includes(input.symbol)) {
    violations.push(
      `Symbol ${input.symbol} is not in the allowed list (${ctx.limits.symbols.join(', ')})`,
    );
  }

  const sizeOk = Number.isFinite(input.size) && input.size > 0;
  if (!sizeOk) violations.push('Order size must be a positive number');

  const limitInvalid =
    input.type === 'limit' && !(Number.isFinite(input.limitPrice) && (input.limitPrice as number) > 0);
  if (limitInvalid) violations.push('Limit orders need a positive price');

  const price = input.type === 'limit' ? (limitInvalid ? null : (input.limitPrice as number)) : ctx.referencePrice;

  let notionalUsd: number | null = null;
  if (price === null || !Number.isFinite(price) || price <= 0) {
    if (!limitInvalid) {
      violations.push(`No fresh reference price for ${input.symbol}; refusing to estimate the order value`);
    }
  } else if (sizeOk) {
    notionalUsd = input.size * price;
    if (notionalUsd > ctx.limits.maxOrderUsd) {
      violations.push(
        `Order value ${usd(notionalUsd)} exceeds the per-order limit of ${usd(ctx.limits.maxOrderUsd)}`,
      );
    }
    if (ctx.spentTodayUsd + notionalUsd > ctx.limits.maxDailyUsd) {
      violations.push(
        `This order would bring today's total to ${usd(ctx.spentTodayUsd + notionalUsd)}, over the daily limit of ${usd(ctx.limits.maxDailyUsd)}`,
      );
    }
  }

  return { allowed: violations.length === 0, violations, notionalUsd };
}
```

- [ ] **Step 4: Run to see it pass** — same command → all tests pass.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 7: Order-request parsing and client IP

**Files:**
- Create: `src/app/execution/order-request.ts`, `src/app/settings/client-ip.ts`
- Test: `src/app/execution/order-request.spec.ts`, `src/app/settings/client-ip.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/app/execution/order-request.spec.ts
import { OrderRequestError, parseOrderRequest } from './order-request';

const ok = { exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 };
const codeOf = (input: Record<string, unknown>) => {
  try {
    parseOrderRequest(input as never);
  } catch (e) {
    return (e as OrderRequestError).code;
  }
  return 'none';
};

describe('parseOrderRequest', () => {
  it('parses a valid market order', () => {
    expect(parseOrderRequest(ok as never)).toEqual({ symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 });
  });

  it('parses a valid limit order and keeps its price', () => {
    expect(parseOrderRequest({ ...ok, type: 'limit', price: 60000 } as never)).toEqual({
      symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.002, price: 60000,
    });
  });

  it('accepts a missing exchange but defaults the type to limit (and then needs a price)', () => {
    expect(codeOf({ symbol: 'BTCUSDT', side: 'buy', size: 1 })).toBe('price_invalid');
  });

  it.each(['okx', 'kucoin', 'mexc', 'binance→okx'])('rejects exchange %s', (exchange) => {
    expect(codeOf({ ...ok, exchange })).toBe('exchange_not_supported');
  });

  it('requires an explicit symbol', () => {
    expect(codeOf({ ...ok, symbol: undefined })).toBe('symbol_required');
    expect(codeOf({ ...ok, symbol: '' })).toBe('symbol_required');
  });

  it.each(['btcusdt', 'BTC/USDT', 'BTC USDT', 'BTC', 'A'.repeat(21)])('rejects symbol %p', (symbol) => {
    expect(codeOf({ ...ok, symbol })).toBe('symbol_invalid');
  });

  it('validates side, type and size', () => {
    expect(codeOf({ ...ok, side: 'hold' })).toBe('side_invalid');
    expect(codeOf({ ...ok, type: 'stop' })).toBe('type_invalid');
    expect(codeOf({ ...ok, size: 0 })).toBe('size_invalid');
    expect(codeOf({ ...ok, size: '1' })).toBe('size_invalid');
    expect(codeOf({ ...ok, size: NaN })).toBe('size_invalid');
  });

  it('requires a positive price for limit orders', () => {
    expect(codeOf({ ...ok, type: 'limit' })).toBe('price_invalid');
    expect(codeOf({ ...ok, type: 'limit', price: -1 })).toBe('price_invalid');
  });
});
```

```ts
// src/app/settings/client-ip.spec.ts
import { clientIp } from './client-ip';

describe('clientIp', () => {
  it('prefers X-Real-IP (nginx overwrites it with $remote_addr)', () => {
    expect(clientIp({ headers: { 'x-real-ip': '203.0.113.9', 'x-forwarded-for': '1.1.1.1' } })).toBe('203.0.113.9');
  });
  it('uses the LAST X-Forwarded-For entry, which our proxy appended (the first can be spoofed)', () => {
    expect(clientIp({ headers: { 'x-forwarded-for': '6.6.6.6, 203.0.113.9' } })).toBe('203.0.113.9');
  });
  it('handles array-valued headers', () => {
    expect(clientIp({ headers: { 'x-real-ip': ['203.0.113.9'] } })).toBe('203.0.113.9');
  });
  it('falls back to req.ip then the socket address', () => {
    expect(clientIp({ headers: {}, ip: '127.0.0.1' })).toBe('127.0.0.1');
    expect(clientIp({ headers: {}, socket: { remoteAddress: '::1' } })).toBe('::1');
  });
  it('returns null when nothing is known', () => {
    expect(clientIp({ headers: {} })).toBeNull();
  });
});
```

- [ ] **Step 2: Run to see them fail** — `npx jest -c jest.backend.config.js src/app/execution/order-request.spec.ts src/app/settings/client-ip.spec.ts` → FAIL, modules not found.

- [ ] **Step 3: Implement**

```ts
// src/app/execution/order-request.ts
import type { OrderSide, OrderType } from '@arb-monitor/shared-types';

export type OrderRequestErrorCode =
  | 'exchange_not_supported'
  | 'symbol_required'
  | 'symbol_invalid'
  | 'side_invalid'
  | 'type_invalid'
  | 'size_invalid'
  | 'price_invalid';

export class OrderRequestError extends Error {
  constructor(
    readonly code: OrderRequestErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'OrderRequestError';
  }
}

export interface ParsedOrderRequest {
  symbol: string;
  side: OrderSide;
  type: OrderType;
  size: number;
  price?: number;
}

const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;

/**
 * Validates an untrusted order request. `exchange`, if present, must be `binance`
 * (the only execution venue); the symbol is explicit and exact (no normalising).
 */
export function parseOrderRequest(input: {
  exchange?: unknown;
  symbol?: unknown;
  side?: unknown;
  type?: unknown;
  size?: unknown;
  price?: unknown;
}): ParsedOrderRequest {
  if (input.exchange !== undefined && input.exchange !== null && input.exchange !== 'binance') {
    throw new OrderRequestError(
      'exchange_not_supported',
      'Orders can only be placed on Binance; the other exchanges are price feeds only.',
    );
  }
  if (typeof input.symbol !== 'string' || input.symbol.length === 0) {
    throw new OrderRequestError('symbol_required', 'A symbol such as BTCUSDT is required.');
  }
  if (!SYMBOL_RE.test(input.symbol)) {
    throw new OrderRequestError('symbol_invalid', `"${input.symbol}" is not a valid Binance symbol (example: BTCUSDT).`);
  }
  if (input.side !== 'buy' && input.side !== 'sell') {
    throw new OrderRequestError('side_invalid', 'Side must be "buy" or "sell".');
  }
  const type = input.type === undefined ? 'limit' : input.type;
  if (type !== 'market' && type !== 'limit') {
    throw new OrderRequestError('type_invalid', 'Type must be "market" or "limit".');
  }
  if (typeof input.size !== 'number' || !Number.isFinite(input.size) || input.size <= 0) {
    throw new OrderRequestError('size_invalid', 'Size must be a positive number.');
  }
  if (type === 'limit') {
    if (typeof input.price !== 'number' || !Number.isFinite(input.price) || input.price <= 0) {
      throw new OrderRequestError('price_invalid', 'Limit orders need a positive price.');
    }
    return { symbol: input.symbol, side: input.side, type, size: input.size, price: input.price };
  }
  return { symbol: input.symbol, side: input.side, type, size: input.size };
}
```

```ts
// src/app/settings/client-ip.ts
type HeaderValue = string | string[] | undefined;

export interface RequestLike {
  headers: Record<string, HeaderValue>;
  ip?: string;
  socket?: { remoteAddress?: string };
}

const first = (v: HeaderValue): string | undefined => (Array.isArray(v) ? v[0] : v)?.trim() || undefined;

/**
 * Real client address. nginx overwrites X-Real-IP with $remote_addr and the API/UI
 * only listen on loopback, so X-Real-IP is trustworthy here. X-Forwarded-For can be
 * forged at its left end; its LAST entry is the one our own proxy appended.
 */
export function clientIp(req: RequestLike): string | null {
  const real = first(req.headers['x-real-ip']);
  if (real) return real;
  const forwarded = first(req.headers['x-forwarded-for']);
  if (forwarded) {
    const parts = forwarded.split(',').map((p) => p.trim()).filter(Boolean);
    if (parts.length) return parts[parts.length - 1];
  }
  return req.ip ?? req.socket?.remoteAddress ?? null;
}
```

- [ ] **Step 4: Run to see them pass** — same command → both suites pass.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 8: DatabaseService — schema, strict queries, ledger queries

**Files:**
- Modify: `src/app/database/database.service.ts`
- Test: `src/app/database/database.service.spec.ts`

- [ ] **Step 1: Write the failing test** (fake pool injected into private fields; spec-only)

```ts
// src/app/database/database.service.spec.ts
import { DatabaseService, DatabaseUnavailableError } from './database.service';

function serviceWithPool(query: jest.Mock | null) {
  const svc = new DatabaseService();
  (svc as unknown as { pool: unknown }).pool = query ? { query } : null;
  (svc as unknown as { ready: boolean }).ready = query !== null;
  return svc;
}

describe('DatabaseService (ledger + strict queries)', () => {
  it('queryStrict throws DatabaseUnavailableError when there is no pool', async () => {
    await expect(serviceWithPool(null).queryStrict('select 1')).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it('queryStrict propagates query errors instead of swallowing them', async () => {
    const svc = serviceWithPool(jest.fn().mockRejectedValue(new Error('boom')));
    await expect(svc.queryStrict('select 1')).rejects.toThrow('boom');
  });

  it('dailyNotionalSince sums non-failed orders since the given time', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [{ total: '412.5' }] });
    const since = new Date('2026-10-03T00:00:00Z');
    expect(await serviceWithPool(q).dailyNotionalSince(since)).toBe(412.5);
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/SUM\(notional_usd\)/);
    expect(sql).toMatch(/status <> 'failed'/);
    expect(params).toEqual([since]);
  });

  it('dailyNotionalSince fails closed when the database is down', async () => {
    await expect(serviceWithPool(null).dailyNotionalSince(new Date())).rejects.toBeInstanceOf(DatabaseUnavailableError);
  });

  it('orderStatusCounts maps the ledger counts', async () => {
    const q = jest.fn().mockResolvedValue({
      rows: [{ placed: 5, filled: 3, cancelled: 1, failed: 2, first_at: new Date('2026-10-01T10:00:00Z') }],
    });
    expect(await serviceWithPool(q).orderStatusCounts()).toEqual({
      placed: 5, filled: 3, cancelled: 1, failed: 2, firstAt: '2026-10-01T10:00:00.000Z',
    });
  });

  it('orderStatusCounts returns zeros and a null start when there is no ledger', async () => {
    expect(await serviceWithPool(null).orderStatusCounts()).toEqual({
      placed: 0, filled: 0, cancelled: 0, failed: 0, firstAt: null,
    });
  });

  it('saveOrder stores the notional and keeps an existing one on conflict', async () => {
    const q = jest.fn().mockResolvedValue({ rows: [] });
    await serviceWithPool(q).saveOrder({
      id: 'o1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002,
      status: 'filled', notionalUsd: 120,
    });
    const [sql, params] = q.mock.calls[0];
    expect(sql).toMatch(/notional_usd/);
    expect(sql).toMatch(/COALESCE\(EXCLUDED\.notional_usd, arb_orders\.notional_usd\)/);
    expect(params).toContain(120);
  });
});
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js src/app/database/database.service.spec.ts` → FAIL (`DatabaseUnavailableError` not exported / methods missing).

- [ ] **Step 3: Edit `database.service.ts`**

(a) Directly after the import lines at the top of the file add:

```ts
/** Thrown by strict queries when Postgres is unavailable. Callers must fail closed. */
export class DatabaseUnavailableError extends Error {
    constructor() {
        super('Database unavailable');
        this.name = 'DatabaseUnavailableError';
    }
}
```

(b) In `migrate()`, replace

```
      CREATE INDEX IF NOT EXISTS arb_orders_time_idx  ON arb_orders (created_at DESC);
    `);
```
with

```
      CREATE INDEX IF NOT EXISTS arb_orders_time_idx  ON arb_orders (created_at DESC);

      ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS notional_usd NUMERIC;

      CREATE TABLE IF NOT EXISTS arb_credentials (
        exchange        TEXT PRIMARY KEY,
        api_key_enc     BYTEA NOT NULL,
        api_secret_enc  BYTEA NOT NULL,
        key_hint        TEXT  NOT NULL,
        master_key_id   TEXT  NOT NULL,
        permissions     JSONB NOT NULL,
        verified_at     TIMESTAMPTZ NOT NULL,
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS arb_settings (
        key        TEXT PRIMARY KEY,
        value      JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS arb_audit_log (
        id      BIGSERIAL PRIMARY KEY,
        at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        ip      TEXT,
        action  TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail  JSONB
      );
      CREATE INDEX IF NOT EXISTS arb_audit_log_action_idx ON arb_audit_log (action, id DESC);
    `);
```

(c) Directly above `/** Run a query if the DB is available; silently no-op otherwise. */` add:

```ts
    /** Like query(), but throws instead of swallowing: use where a missing DB must stop the action. */
    async queryStrict(
        text: string,
        params: unknown[] = [],
    ): Promise<import('pg').QueryResult> {
        if (!this.pool || !this.ready) throw new DatabaseUnavailableError();
        return this.pool.query(text, params as never[]);
    }
```

(d) In `saveOrder`: add `notionalUsd?: number;` after `avgFillPrice?: number;` in the parameter type, and replace the INSERT with:

```ts
        await this.query(
            `INSERT INTO arb_orders
         (id, exchange, symbol, side, type, size, price, status, requested_size, filled_size, avg_fill_price, notional_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         filled_size = EXCLUDED.filled_size,
         avg_fill_price = EXCLUDED.avg_fill_price,
         notional_usd = COALESCE(EXCLUDED.notional_usd, arb_orders.notional_usd),
         updated_at = now()`,
            [
                order.id,
                order.exchange,
                order.symbol ?? null,
                order.side,
                order.type ?? 'market',
                order.size,
                order.price ?? null,
                order.status,
                order.requestedSize ?? order.size,
                order.filledSize ?? 0,
                order.avgFillPrice ?? null,
                order.notionalUsd ?? null,
            ],
        );
```

(e) Append these methods before the final `}` of the class:

```ts
    /** Total notional accepted since `since` (failed orders excluded). Throws when the DB is down. */
    async dailyNotionalSince(since: Date): Promise<number> {
        const res = await this.queryStrict(
            `SELECT COALESCE(SUM(notional_usd), 0) AS total
         FROM arb_orders WHERE created_at >= $1 AND status <> 'failed'`,
            [since],
        );
        return Number(res.rows[0]?.total ?? 0);
    }

    /** Honest order counts straight from the ledger. */
    async orderStatusCounts(): Promise<{
        placed: number; filled: number; cancelled: number; failed: number; firstAt: string | null;
    }> {
        const res = await this.query(
            `SELECT COUNT(*) FILTER (WHERE status <> 'failed')::int AS placed,
              COUNT(*) FILTER (WHERE status = 'filled')::int AS filled,
              COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
              MIN(created_at) AS first_at
       FROM arb_orders`,
        );
        const r = res?.rows[0];
        return {
            placed: Number(r?.placed ?? 0),
            filled: Number(r?.filled ?? 0),
            cancelled: Number(r?.cancelled ?? 0),
            failed: Number(r?.failed ?? 0),
            firstAt: r?.first_at ? new Date(r.first_at).toISOString() : null,
        };
    }
```

(If a multi-line `old_string` fails to match because the file uses CRLF, anchor on single lines instead.)

- [ ] **Step 4: Run to see it pass** — `npx jest -c jest.backend.config.js src/app/database/database.service.spec.ts` → 7 passed.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output. (SQL syntax itself is verified against the real Postgres in Plan 3 with a rolled-back transaction.)

---

### Task 9: Harden `BinanceExecutionStrategy` (mainnet only, explicit symbol, honest prices)

**Files:**
- Modify: `src/app/execution/binance-execution.strategy.ts`, `src/app/execution/execution.strategy.ts`
- Test: `src/app/execution/binance-execution.strategy.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/app/execution/binance-execution.strategy.spec.ts
import { BinanceExecutionStrategy } from './binance-execution.strategy';

const KEY = 'K'.repeat(64);
const SECRET = 'S'.repeat(64);

const resp = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  json: async () => body,
  text: async () => JSON.stringify(body),
});

function make() {
  const gateway = { broadcastOrder: jest.fn() };
  const strategy = new BinanceExecutionStrategy(gateway as never);
  strategy.configure(KEY, SECRET);
  return { strategy, gateway };
}

const marketBuy = (over: Record<string, unknown> = {}) =>
  ({
    id: 'ord_1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002,
    status: 'pending', requestedSize: 0.002, filledSize: 0, fills: [],
    createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...over,
  }) as never;

describe('BinanceExecutionStrategy', () => {
  const realFetch = global.fetch;
  afterEach(() => {
    global.fetch = realFetch;
    delete process.env.BINANCE_BASE_URL;
  });

  it('toggles configured state with configure/disconnect', () => {
    const strategy = new BinanceExecutionStrategy({ broadcastOrder: jest.fn() } as never);
    expect(strategy.isConfigured).toBe(false);
    strategy.configure(KEY, SECRET);
    expect(strategy.isConfigured).toBe(true);
    strategy.disconnect();
    expect(strategy.isConfigured).toBe(false);
  });

  it('refuses an order without a valid symbol and never calls the network', async () => {
    const fetchMock = jest.fn();
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy({ symbol: undefined }))).rejects.toThrow(/valid symbol/);
    await expect(strategy.execute(marketBuy({ symbol: 'btc/usdt' }))).rejects.toThrow(/valid symbol/);
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('always targets Binance mainnet, even if BINANCE_BASE_URL points at the testnet', async () => {
    process.env.BINANCE_BASE_URL = 'https://testnet.binance.vision';
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ orderId: 1, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await strategy.execute(marketBuy());
    expect(fetchMock.mock.calls[0][0]).toMatch(/^https:\/\/api\.binance\.com\/api\/v3\/order\?/);
  });

  it('sends a signed POST carrying the API key header and the order fields', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ orderId: 1, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await strategy.execute(marketBuy());
    const [url, init] = fetchMock.mock.calls[0];
    const u = new URL(url);
    expect(u.pathname).toBe('/api/v3/order');
    expect(u.searchParams.get('symbol')).toBe('BTCUSDT');
    expect(u.searchParams.get('side')).toBe('BUY');
    expect(u.searchParams.get('type')).toBe('MARKET');
    expect(u.searchParams.get('quantity')).toBe('0.002');
    expect(u.searchParams.get('signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(u.searchParams.has('price')).toBe(false);
    expect(init.method).toBe('POST');
    expect(init.headers['X-MBX-APIKEY']).toBe(KEY);
    expect(url).not.toContain(SECRET);
  });

  it('derives a market order\'s average price from cummulativeQuoteQty / executedQty', async () => {
    global.fetch = jest
      .fn()
      .mockResolvedValueOnce(
        resp({ orderId: 7, status: 'FILLED', executedQty: '0.002', cummulativeQuoteQty: '120.5', price: '0.00000000', clientOrderId: 'c1' }),
      )
      .mockResolvedValue(resp([])) as never;
    const { strategy } = make();
    const { order, fill } = await strategy.execute(marketBuy());
    expect(order.status).toBe('filled');
    expect(order.symbol).toBe('BTCUSDT');
    expect(order.avgFillPrice).toBeCloseTo(60250, 6);
    expect(fill?.price).toBeCloseTo(60250, 6);
  });

  it('does not report a fill when nothing executed', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(resp({ orderId: 8, status: 'NEW', executedQty: '0' })) as never;
    const { strategy } = make();
    const { order, fill } = await strategy.execute(marketBuy());
    expect(order.status).toBe('submitted');
    expect(fill).toBeUndefined();
  });

  it('throws when Binance rejects the order so the caller can record a failure', async () => {
    global.fetch = jest.fn().mockResolvedValueOnce(resp({ code: -1013, msg: 'Filter failure: NOTIONAL' }, 400)) as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy())).rejects.toThrow(/HTTP 400/);
  });

  it('opens the auth circuit for 60 s after a 401 and then refuses without calling Binance', async () => {
    const fetchMock = jest.fn().mockResolvedValueOnce(resp({ code: -2015, msg: 'Invalid API-key' }, 401));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy())).rejects.toThrow(/HTTP 401/);
    await expect(strategy.execute(marketBuy())).rejects.toThrow(/circuit/);
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });

  it('configure() with fresh credentials closes the auth circuit', async () => {
    const fetchMock = jest
      .fn()
      .mockResolvedValueOnce(resp({}, 401))
      .mockResolvedValueOnce(resp({ orderId: 9, status: 'NEW', executedQty: '0' }));
    global.fetch = fetchMock as never;
    const { strategy } = make();
    await expect(strategy.execute(marketBuy())).rejects.toThrow();
    strategy.configure(KEY, SECRET);
    await expect(strategy.execute(marketBuy())).resolves.toBeDefined();
  });
});
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js src/app/execution/binance-execution.strategy.spec.ts` → FAIL (`disconnect` missing, testnet URL honoured, etc.).

- [ ] **Step 3: Edit `execution.strategy.ts`** — add one line inside `export abstract class ExecutionStrategy {`:

```ts
  abstract readonly isConfigured: boolean;
```

- [ ] **Step 4: Edit `binance-execution.strategy.ts`** (Read the whole file first)

(a) Add imports after the existing imports:
```ts
import { BINANCE_BASE_URL } from './binance-constants';
import { buildSignedQuery } from './binance-signing';
```
(b) Replace the class doc comment (the block starting ` * Live order execution via Binance Spot REST API` through the closing `*/`) with:
```ts
/**
 * Live order execution via Binance Spot REST API (HMAC-SHA256 signed), mainnet only.
 *
 * Credentials are stored encrypted in Postgres and loaded by CredentialsService
 * (Settings → Binance connection); there is no environment variable, testnet, or
 * base-URL override. Every order must carry an explicit, validated symbol.
 */
```
(c) Replace `private readonly baseUrl: string;` with `private readonly baseUrl = BINANCE_BASE_URL;` and replace the constructor with `constructor(private readonly ws: WsEventsGateway) {}`.
(d) Directly after the `configure(...)` method add:
```ts
  /** Forget the credentials (Settings → Disconnect). */
  disconnect(): void {
    this.apiKey = '';
    this.apiSecret = '';
    this.configured = false;
    this.authBlockedUntil = 0;
    this.logger.log('Binance credentials cleared');
  }
```
(e) In `execute`, replace `const binanceSymbol = this.normaliseSymbol(order.exchange, order.route);` with `const binanceSymbol = this.requireSymbol(order);`
(f) Replace the line `const avgFillPrice = typeof data.price === 'string' ? parseFloat(data.price) : undefined;` with:
```ts
    const cumulativeQuote = typeof data.cummulativeQuoteQty === 'string' ? parseFloat(data.cummulativeQuoteQty) : 0;
    const quotedPrice = typeof data.price === 'string' ? parseFloat(data.price) : 0;
    // Market orders report price "0"; the real average is quote spent / base filled.
    const avgFillPrice =
      filledQty > 0 && cumulativeQuote > 0 ? cumulativeQuote / filledQty : quotedPrice > 0 ? quotedPrice : undefined;
```
(g) In `const updated: Order = {` replace `...order,\n      status: this.mapStatus(binanceStatus),` with:
```ts
      ...order,
      symbol: binanceSymbol,
      route: binanceSymbol,
      status: this.mapStatus(binanceStatus),
```
(h) In `cancel`, in the `cancelled: Order` literal, change `route: symbol,` to `route: symbol,\n        symbol,`.
(i) In `binanceOrderToDomain`, change `route: typeof o.symbol === 'string' ? o.symbol : '',` to:
```ts
      route: typeof o.symbol === 'string' ? o.symbol : '',
      symbol: typeof o.symbol === 'string' ? o.symbol : undefined,
```
(j) Replace the body message of `ensureConfigured` with `'Binance is not connected — connect your API keys in Settings.'`.
(k) Replace the whole `normaliseSymbol` method with:
```ts
  private requireSymbol(order: Order): string {
    const symbol = order.symbol;
    if (!symbol || !/^[A-Z0-9]{5,20}$/.test(symbol)) {
      throw new Error(`Order has no valid symbol ("${symbol ?? ''}"); refusing to send it to Binance.`);
    }
    return symbol;
  }
```
(l) In `signedRequest`: replace the block from `// Binance requires timestamp + recvWindow on every signed endpoint.` through `const target = \`${path}?${query}&signature=${signature}\`;` with:
```ts
    // buildSignedQuery injects recvWindow + timestamp and appends the HMAC signature.
    const target = `${path}?${buildSignedQuery(this.apiSecret, params)}`;
```
and change the circuit message `'Binance auth circuit open — credentials were rejected. Reconfigure via POST /api/execution/config.'` to `'Binance auth circuit open — credentials were rejected. Reconnect your API keys in Settings.'`, and the log message `'Binance rejected credentials (HTTP 401 / -2015). Pausing signed requests for 60s — set valid keys via POST /api/execution/config.'` to `'Binance rejected credentials (HTTP 401 / -2015). Pausing signed requests for 60s — reconnect your API keys in Settings.'`.
(m) Delete the private `hmac()` method entirely.

- [ ] **Step 5: Run to see it pass** — `npx jest -c jest.backend.config.js src/app/execution/binance-execution.strategy.spec.ts` → all pass (9).

- [ ] **Step 6: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 10: AuditService, LimitsService, CredentialsRepository, SettingsCoreModule

**Files:**
- Create: `src/app/settings/audit.service.ts`, `limits.service.ts`, `credentials.repository.ts`, `settings-core.module.ts`
- Test: `src/app/settings/audit.service.spec.ts`, `limits.service.spec.ts`, `credentials.repository.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/app/settings/audit.service.spec.ts
import { AuditService, maskIp, sanitizeDetail } from './audit.service';

describe('sanitizeDetail', () => {
  it('redacts anything that looks like a credential, at any depth', () => {
    const out = sanitizeDetail({
      keyHint: 'a1b2', apiKey: 'AAA', apiSecret: 'BBB', nested: { password: 'p', token: 't', ok: 1 },
      Authorization: 'Bearer x', signature: 'sig',
    }) as Record<string, any>;
    expect(out.keyHint).toBe('a1b2');
    expect(out.apiKey).toBe('[redacted]');
    expect(out.apiSecret).toBe('[redacted]');
    expect(out.nested).toEqual({ password: '[redacted]', token: '[redacted]', ok: 1 });
    expect(out.Authorization).toBe('[redacted]');
    expect(out.signature).toBe('[redacted]');
  });
  it('bounds long strings, deep nesting and long arrays', () => {
    expect((sanitizeDetail('x'.repeat(500)) as string).length).toBeLessThanOrEqual(301);
    expect(sanitizeDetail({ a: { b: { c: { d: 1 } } } })).toEqual({ a: { b: { c: '[truncated]' } } });
    expect((sanitizeDetail(Array.from({ length: 50 }, (_, i) => i)) as unknown[]).length).toBe(20);
  });
  it('maps undefined to null and never throws on odd values', () => {
    expect(sanitizeDetail(undefined)).toBeNull();
    expect(() => sanitizeDetail({ f: () => 1, b: BigInt(1), s: Symbol('x') })).not.toThrow();
  });
});

describe('maskIp', () => {
  it('masks the last IPv4 octet and the tail of IPv6', () => {
    expect(maskIp('203.0.113.9')).toBe('203.0.113.x');
    expect(maskIp('2001:db8:85a3:0:0:8a2e:370:7334')).toBe('2001:db8:85a3:…');
    expect(maskIp(null)).toBeNull();
    expect(maskIp('weird')).toBe('x');
  });
});

describe('AuditService', () => {
  it('records a sanitised entry', async () => {
    const db = { query: jest.fn().mockResolvedValue({ rows: [] }) };
    await new AuditService(db as never).record({
      ip: '203.0.113.9', action: 'settings.exchange.connect', outcome: 'ok', detail: { apiSecret: 'SECRET', keyHint: 'ab12' },
    });
    const [sql, params] = db.query.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_audit_log/);
    expect(params[0]).toBe('203.0.113.9');
    expect(JSON.stringify(params)).not.toContain('SECRET');
    expect(params[3]).toContain('ab12');
  });
  it('never throws when the write fails', async () => {
    const db = { query: jest.fn().mockRejectedValue(new Error('down')) };
    await expect(new AuditService(db as never).record({ action: 'x', outcome: 'error' })).resolves.toBeUndefined();
  });
  it('lists recent entries with masked IPs, newest first', async () => {
    const db = {
      query: jest.fn().mockResolvedValue({
        rows: [{ id: '2', at: '2026-10-03T10:00:00Z', ip: '203.0.113.9', action: 'settings.exchange.connect', outcome: 'ok', detail: { keyHint: 'ab12' } }],
      }),
    };
    const rows = await new AuditService(db as never).recent(20, 'settings.');
    expect(db.query.mock.calls[0][1]).toEqual(['settings.%', 20]);
    expect(rows).toEqual([
      { id: 2, at: '2026-10-03T10:00:00.000Z', ip: '203.0.113.x', action: 'settings.exchange.connect', outcome: 'ok', detail: { keyHint: 'ab12' } },
    ]);
  });
  it('returns an empty list when the database is down', async () => {
    const db = { query: jest.fn().mockResolvedValue(null) };
    expect(await new AuditService(db as never).recent()).toEqual([]);
  });
});
```

```ts
// src/app/settings/limits.service.spec.ts
import { DEFAULT_LIMITS, LimitsValidationError } from './limits';
import { LimitsService } from './limits.service';

describe('LimitsService', () => {
  it('returns the defaults when nothing is stored', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    expect(await new LimitsService(db as never).get()).toEqual(DEFAULT_LIMITS);
  });
  it('returns stored limits', async () => {
    const stored = { symbols: ['ETHUSDT'], maxOrderUsd: 50, maxDailyUsd: 100 };
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [{ value: stored }] }) };
    expect(await new LimitsService(db as never).get()).toEqual(stored);
  });
  it('falls back to safe defaults when the stored row is corrupt', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [{ value: { symbols: [] } }] }) };
    expect(await new LimitsService(db as never).get()).toEqual(DEFAULT_LIMITS);
  });
  it('propagates database errors from get() so callers fail closed', async () => {
    const db = { queryStrict: jest.fn().mockRejectedValue(new Error('down')) };
    await expect(new LimitsService(db as never).get()).rejects.toThrow('down');
  });
  it('validates before writing and persists the normalised value', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    const svc = new LimitsService(db as never);
    await expect(svc.put({ symbols: [], maxOrderUsd: 1, maxDailyUsd: 1 })).rejects.toBeInstanceOf(LimitsValidationError);
    expect(db.queryStrict).not.toHaveBeenCalled();
    const saved = await svc.put({ symbols: ['btcusdt'], maxOrderUsd: 10, maxDailyUsd: 20 });
    expect(saved).toEqual({ symbols: ['BTCUSDT'], maxOrderUsd: 10, maxDailyUsd: 20 });
    const [sql, params] = db.queryStrict.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_settings/);
    expect(JSON.parse(params[0])).toEqual(saved);
  });
});
```

```ts
// src/app/settings/credentials.repository.spec.ts
import { CredentialsRepository } from './credentials.repository';

const stored = {
  exchange: 'binance',
  apiKeyEnc: Buffer.from('k'),
  apiSecretEnc: Buffer.from('s'),
  keyHint: 'ab12',
  masterKeyId: 'deadbeef',
  permissions: { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true },
  verifiedAt: new Date('2026-10-03T10:00:00Z'),
};

describe('CredentialsRepository', () => {
  it('returns null when no row exists', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    expect(await new CredentialsRepository(db as never).get('binance')).toBeNull();
  });
  it('maps a row to a StoredCredential', async () => {
    const db = {
      queryStrict: jest.fn().mockResolvedValue({
        rows: [{
          exchange: 'binance', api_key_enc: stored.apiKeyEnc, api_secret_enc: stored.apiSecretEnc, key_hint: 'ab12',
          master_key_id: 'deadbeef', permissions: stored.permissions, verified_at: stored.verifiedAt, updated_at: stored.verifiedAt,
        }],
      }),
    };
    const got = await new CredentialsRepository(db as never).get('binance');
    expect(got).toMatchObject({ exchange: 'binance', keyHint: 'ab12', masterKeyId: 'deadbeef', permissions: stored.permissions });
    expect(got?.apiKeyEnc).toEqual(stored.apiKeyEnc);
  });
  it('upserts by exchange', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    await new CredentialsRepository(db as never).put(stored);
    const [sql, params] = db.queryStrict.mock.calls[0];
    expect(sql).toMatch(/INSERT INTO arb_credentials/);
    expect(sql).toMatch(/ON CONFLICT \(exchange\) DO UPDATE/);
    expect(params[0]).toBe('binance');
    expect(params[1]).toEqual(stored.apiKeyEnc);
  });
  it('deletes by exchange', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    await new CredentialsRepository(db as never).delete('binance');
    expect(db.queryStrict.mock.calls[0][1]).toEqual(['binance']);
  });
});
```

- [ ] **Step 2: Run to see them fail** — `npx jest -c jest.backend.config.js src/app/settings` → FAIL, modules not found.

- [ ] **Step 3: Implement**

```ts
// src/app/settings/audit.service.ts
import { Injectable, Logger } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';

export type AuditOutcome = 'ok' | 'rejected' | 'error';

export interface AuditEntry {
  id: number;
  at: string;
  ip: string | null;
  action: string;
  outcome: AuditOutcome;
  detail: Record<string, unknown>;
}

const SENSITIVE = /secret|api[-_]?key|password|passphrase|token|authorization|signature/i;
const MAX_STRING = 300;

/** Redacts anything credential-like and bounds sizes. Never throws. */
export function sanitizeDetail(value: unknown, depth = 0): unknown {
  if (value === undefined) return null;
  if (value === null || typeof value === 'number' || typeof value === 'boolean') return value;
  if (typeof value === 'string') return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  if (typeof value === 'object') {
    if (depth >= 3) return '[truncated]';
    if (Array.isArray(value)) return value.slice(0, 20).map((v) => sanitizeDetail(v, depth + 1));
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      out[k] = SENSITIVE.test(k) ? '[redacted]' : sanitizeDetail(v, depth + 1);
    }
    return out;
  }
  return String(typeof value === 'symbol' ? value.toString() : value);
}

/** The site is open to everyone, so the audit list shows only a masked address. */
export function maskIp(ip: string | null): string | null {
  if (ip === null) return null;
  if (/^\d{1,3}(\.\d{1,3}){3}$/.test(ip)) return ip.replace(/\.\d{1,3}$/, '.x');
  if (ip.includes(':')) return `${ip.split(':').slice(0, 3).join(':')}:…`;
  return 'x';
}

@Injectable()
export class AuditService {
  private readonly logger = new Logger(AuditService.name);

  constructor(private readonly db: DatabaseService) {}

  async record(entry: {
    ip?: string | null;
    action: string;
    outcome: AuditOutcome;
    detail?: Record<string, unknown>;
  }): Promise<void> {
    try {
      await this.db.query(
        `INSERT INTO arb_audit_log (ip, action, outcome, detail) VALUES ($1, $2, $3, $4::jsonb)`,
        [entry.ip ?? null, entry.action, entry.outcome, JSON.stringify(sanitizeDetail(entry.detail ?? {}))],
      );
    } catch (err) {
      this.logger.warn(`Audit write failed: ${(err as Error).message}`);
    }
  }

  async recent(limit = 20, actionPrefix = ''): Promise<AuditEntry[]> {
    const res = await this.db.query(
      `SELECT id, at, ip, action, outcome, detail FROM arb_audit_log
       WHERE action LIKE $1 ORDER BY id DESC LIMIT $2`,
      [`${actionPrefix}%`, Math.min(Math.max(limit, 1), 100)],
    );
    return (res?.rows ?? []).map((r) => ({
      id: Number(r.id),
      at: new Date(r.at).toISOString(),
      ip: maskIp(r.ip ?? null),
      action: r.action,
      outcome: r.outcome,
      detail: r.detail ?? {},
    }));
  }
}
```

```ts
// src/app/settings/limits.service.ts
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { DEFAULT_LIMITS, OrderLimits, parseLimits } from './limits';

@Injectable()
export class LimitsService {
  constructor(private readonly db: DatabaseService) {}

  /** Stored limits, or safe defaults. Throws DatabaseUnavailableError when the DB is down (fail closed). */
  async get(): Promise<OrderLimits> {
    const res = await this.db.queryStrict(`SELECT value FROM arb_settings WHERE key = 'limits'`);
    const raw = res.rows[0]?.value;
    if (!raw) return DEFAULT_LIMITS;
    try {
      return parseLimits(raw);
    } catch {
      return DEFAULT_LIMITS; // a corrupt row must never loosen the limits
    }
  }

  async put(input: unknown): Promise<OrderLimits> {
    const limits = parseLimits(input);
    await this.db.queryStrict(
      `INSERT INTO arb_settings (key, value) VALUES ('limits', $1::jsonb)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()`,
      [JSON.stringify(limits)],
    );
    return limits;
  }
}
```

```ts
// src/app/settings/credentials.repository.ts
import { Injectable } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import type { KeyPermissions } from './exchange-key-validator';

export interface StoredCredential {
  exchange: string;
  apiKeyEnc: Buffer;
  apiSecretEnc: Buffer;
  keyHint: string;
  masterKeyId: string;
  permissions: KeyPermissions;
  verifiedAt: Date;
}

@Injectable()
export class CredentialsRepository {
  constructor(private readonly db: DatabaseService) {}

  async get(exchange: string): Promise<StoredCredential | null> {
    const res = await this.db.queryStrict(
      `SELECT exchange, api_key_enc, api_secret_enc, key_hint, master_key_id, permissions, verified_at
       FROM arb_credentials WHERE exchange = $1`,
      [exchange],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      exchange: row.exchange,
      apiKeyEnc: row.api_key_enc,
      apiSecretEnc: row.api_secret_enc,
      keyHint: row.key_hint,
      masterKeyId: row.master_key_id,
      permissions: row.permissions,
      verifiedAt: new Date(row.verified_at),
    };
  }

  async put(c: StoredCredential): Promise<void> {
    await this.db.queryStrict(
      `INSERT INTO arb_credentials
         (exchange, api_key_enc, api_secret_enc, key_hint, master_key_id, permissions, verified_at)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7)
       ON CONFLICT (exchange) DO UPDATE SET
         api_key_enc = EXCLUDED.api_key_enc, api_secret_enc = EXCLUDED.api_secret_enc,
         key_hint = EXCLUDED.key_hint, master_key_id = EXCLUDED.master_key_id,
         permissions = EXCLUDED.permissions, verified_at = EXCLUDED.verified_at, updated_at = now()`,
      [c.exchange, c.apiKeyEnc, c.apiSecretEnc, c.keyHint, c.masterKeyId, JSON.stringify(c.permissions), c.verifiedAt],
    );
  }

  async delete(exchange: string): Promise<void> {
    await this.db.queryStrict(`DELETE FROM arb_credentials WHERE exchange = $1`, [exchange]);
  }
}
```

```ts
// src/app/settings/settings-core.module.ts
import { Module } from '@nestjs/common';
import { AuditService } from './audit.service';
import { CREDENTIAL_VAULT, createVaultFromEnv } from './credential-vault';
import { CredentialsRepository } from './credentials.repository';
import { ExchangeKeyValidator } from './exchange-key-validator';
import { LimitsService } from './limits.service';

/** Settings building blocks with no dependency on the execution layer (avoids a module cycle). */
@Module({
  providers: [
    CredentialsRepository,
    AuditService,
    LimitsService,
    { provide: ExchangeKeyValidator, useFactory: () => new ExchangeKeyValidator() },
    { provide: CREDENTIAL_VAULT, useFactory: () => createVaultFromEnv() },
  ],
  exports: [CredentialsRepository, AuditService, LimitsService, ExchangeKeyValidator, CREDENTIAL_VAULT],
})
export class SettingsCoreModule {}
```

- [ ] **Step 4: Run** — `npx jest -c jest.backend.config.js src/app/settings/audit.service.spec.ts src/app/settings/limits.service.spec.ts src/app/settings/credentials.repository.spec.ts`
Expected: these three pass. (`credentials.repository.ts` and `settings-core.module.ts` import `./exchange-key-validator`, created in Task 11 — if ts-jest reports it missing, do Task 11 Step 3 first, then re-run.)

- [ ] **Step 5: Checkpoint** — after Task 11 exists: `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 11: ExchangeKeyValidator

**Files:**
- Create: `src/app/settings/exchange-key-validator.ts`
- Test: `src/app/settings/exchange-key-validator.spec.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/app/settings/exchange-key-validator.spec.ts
import { ExchangeKeyValidator, KeyValidationError } from './exchange-key-validator';

const KEY = 'K'.repeat(64);
const SECRET = 'S'.repeat(64);
const resp = (body: unknown, status = 200) => ({
  ok: status < 400,
  status,
  text: async () => JSON.stringify(body),
});

const restrictions = (over: Record<string, unknown> = {}) => ({
  ipRestrict: true, enableWithdrawals: false, enableSpotAndMarginTrading: true, ...over,
});

function validatorWith(...responses: Array<ReturnType<typeof resp> | Error>) {
  const fetchFn = jest.fn();
  for (const r of responses) {
    if (r instanceof Error) fetchFn.mockRejectedValueOnce(r);
    else fetchFn.mockResolvedValueOnce(r);
  }
  return { validator: new ExchangeKeyValidator(fetchFn as never, () => 1700000000000), fetchFn };
}

const codeOf = async (p: Promise<unknown>) => {
  try {
    await p;
  } catch (e) {
    return (e as KeyValidationError).code;
  }
  return 'none';
};

describe('ExchangeKeyValidator', () => {
  it('accepts a trading key that cannot withdraw and reports its permissions', async () => {
    const { validator } = validatorWith(resp({ canTrade: true }), resp(restrictions()));
    expect(await validator.validate(KEY, SECRET)).toEqual({
      spotTrading: true, withdrawalsEnabled: false, ipRestricted: true,
    });
  });

  it('reports ipRestricted=false so the caller can warn', async () => {
    const { validator } = validatorWith(resp({ canTrade: true }), resp(restrictions({ ipRestrict: false })));
    expect((await validator.validate(KEY, SECRET)).ipRestricted).toBe(false);
  });

  it('rejects a key that can withdraw funds', async () => {
    const { validator } = validatorWith(resp({ canTrade: true }), resp(restrictions({ enableWithdrawals: true })));
    expect(await codeOf(validator.validate(KEY, SECRET))).toBe('withdrawals_enabled');
  });

  it('rejects a key that cannot trade spot', async () => {
    expect(await codeOf(validatorWith(resp({ canTrade: false }), resp(restrictions())).validator.validate(KEY, SECRET))).toBe('cannot_trade');
    expect(
      await codeOf(validatorWith(resp({ canTrade: true }), resp(restrictions({ enableSpotAndMarginTrading: false }))).validator.validate(KEY, SECRET)),
    ).toBe('cannot_trade');
  });

  it('maps a Binance 400/401/403 to binance_rejected with Binance\'s message but never the credentials', async () => {
    const { validator } = validatorWith(resp({ code: -2015, msg: 'Invalid API-key, IP, or permissions for action.' }, 401));
    try {
      await validator.validate(KEY, SECRET);
      throw new Error('should have thrown');
    } catch (e) {
      const err = e as KeyValidationError;
      expect(err.code).toBe('binance_rejected');
      expect(err.message).toContain('Invalid API-key');
      expect(err.message).not.toContain(KEY);
      expect(err.message).not.toContain(SECRET);
    }
  });

  it.each([429, 418, 500, 503])('treats HTTP %i as binance_unreachable', async (status) => {
    expect(await codeOf(validatorWith(resp({}, status)).validator.validate(KEY, SECRET))).toBe('binance_unreachable');
  });

  it('treats a network failure as binance_unreachable', async () => {
    expect(await codeOf(validatorWith(new Error('ECONNRESET')).validator.validate(KEY, SECRET))).toBe('binance_unreachable');
  });

  it('sends signed GETs to mainnet with the key header and never the secret', async () => {
    const { validator, fetchFn } = validatorWith(resp({ canTrade: true }), resp(restrictions()));
    await validator.validate(KEY, SECRET);
    const [accountUrl, accountInit] = fetchFn.mock.calls[0];
    const [restrictionsUrl] = fetchFn.mock.calls[1];
    expect(accountUrl).toMatch(/^https:\/\/api\.binance\.com\/api\/v3\/account\?/);
    expect(restrictionsUrl).toMatch(/^https:\/\/api\.binance\.com\/sapi\/v1\/account\/apiRestrictions\?/);
    expect(new URL(accountUrl).searchParams.get('signature')).toMatch(/^[0-9a-f]{64}$/);
    expect(new URL(accountUrl).searchParams.get('timestamp')).toBe('1700000000000');
    expect(accountInit.method).toBe('GET');
    expect(accountInit.headers['X-MBX-APIKEY']).toBe(KEY);
    expect(accountUrl).not.toContain(SECRET);
  });
});
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js src/app/settings/exchange-key-validator.spec.ts` → FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
// src/app/settings/exchange-key-validator.ts
import { BINANCE_BASE_URL } from '../execution/binance-constants';
import { buildSignedQuery } from '../execution/binance-signing';

export type KeyErrorCode = 'binance_rejected' | 'cannot_trade' | 'withdrawals_enabled' | 'binance_unreachable';

export class KeyValidationError extends Error {
  constructor(
    readonly code: KeyErrorCode,
    message: string,
  ) {
    super(message);
    this.name = 'KeyValidationError';
  }
}

export interface KeyPermissions {
  spotTrading: boolean;
  withdrawalsEnabled: boolean;
  ipRestricted: boolean;
}

type FetchFn = (
  url: string,
  init: { method: string; headers: Record<string, string> },
) => Promise<{ ok: boolean; status: number; text(): Promise<string> }>;

/** Verifies a key against Binance before it is stored. Never includes the key/secret in errors. */
export class ExchangeKeyValidator {
  constructor(
    private readonly fetchFn: FetchFn = (url, init) => fetch(url, init),
    private readonly now: () => number = Date.now,
  ) {}

  async validate(apiKey: string, apiSecret: string): Promise<KeyPermissions> {
    const account = (await this.signedGet('/api/v3/account', apiKey, apiSecret)) as { canTrade?: boolean };
    const restrictions = (await this.signedGet('/sapi/v1/account/apiRestrictions', apiKey, apiSecret)) as {
      enableWithdrawals?: boolean;
      ipRestrict?: boolean;
      enableSpotAndMarginTrading?: boolean;
    };

    const permissions: KeyPermissions = {
      spotTrading: account.canTrade === true && restrictions.enableSpotAndMarginTrading !== false,
      withdrawalsEnabled: restrictions.enableWithdrawals === true,
      ipRestricted: restrictions.ipRestrict === true,
    };

    if (permissions.withdrawalsEnabled) {
      throw new KeyValidationError(
        'withdrawals_enabled',
        'This API key can withdraw funds. Disable withdrawals on the key in Binance, then connect it again.',
      );
    }
    if (!permissions.spotTrading) {
      throw new KeyValidationError(
        'cannot_trade',
        'This API key cannot trade spot. Enable "Spot & Margin Trading" on the key in Binance.',
      );
    }
    return permissions;
  }

  private async signedGet(path: string, apiKey: string, apiSecret: string): Promise<unknown> {
    const query = buildSignedQuery(apiSecret, {}, this.now());
    let res: Awaited<ReturnType<FetchFn>>;
    try {
      res = await this.fetchFn(`${BINANCE_BASE_URL}${path}?${query}`, {
        method: 'GET',
        headers: { 'X-MBX-APIKEY': apiKey, Accept: 'application/json' },
      });
    } catch {
      throw new KeyValidationError('binance_unreachable', 'Could not reach Binance to verify the key. Try again shortly.');
    }
    const text = await res.text().catch(() => '');
    if (res.ok) {
      try {
        return JSON.parse(text);
      } catch {
        throw new KeyValidationError('binance_unreachable', 'Binance returned an unreadable response. Try again shortly.');
      }
    }
    if (res.status === 400 || res.status === 401 || res.status === 403) {
      let msg = 'the key was not accepted';
      try {
        const parsed = JSON.parse(text) as { msg?: unknown };
        if (typeof parsed.msg === 'string') msg = parsed.msg.slice(0, 200);
      } catch {
        /* keep the generic message */
      }
      throw new KeyValidationError('binance_rejected', `Binance rejected the key: ${msg}`);
    }
    throw new KeyValidationError('binance_unreachable', `Binance is not responding normally (HTTP ${res.status}). Try again shortly.`);
  }
}
```

- [ ] **Step 4: Run to see it pass** — same command → all pass (14). Then re-run `npx jest -c jest.backend.config.js src/app/settings` → all settings specs pass.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 12: CredentialsService, SettingsController, SettingsModule

**Files:**
- Create: `src/app/settings/credentials.service.ts`, `settings.controller.ts`, `settings.module.ts`
- Test: `src/app/settings/credentials.service.spec.ts`, `settings.controller.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/app/settings/credentials.service.spec.ts
import {
  BadGatewayException, BadRequestException, ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { randomBytes } from 'node:crypto';
import { CredentialVault } from './credential-vault';
import { CredentialsService } from './credentials.service';
import { KeyValidationError } from './exchange-key-validator';
import type { StoredCredential } from './credentials.repository';

const KEY = 'A'.repeat(64);
const SECRET = 'B'.repeat(64);
const PERMS = { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true };
const vault = () => new CredentialVault(randomBytes(32).toString('base64'));

function setup(opts: { vault?: CredentialVault | null; dbReady?: boolean; validate?: jest.Mock } = {}) {
  let row: StoredCredential | null = null;
  const repo = {
    get: jest.fn(async () => row),
    put: jest.fn(async (c: StoredCredential) => { row = c; }),
    delete: jest.fn(async () => { row = null; }),
  };
  const validator = { validate: opts.validate ?? jest.fn(async () => PERMS) };
  let configured = false;
  const strategy = {
    get isConfigured() { return configured; },
    configure: jest.fn(() => { configured = true; }),
    disconnect: jest.fn(() => { configured = false; }),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const db = { isReady: opts.dbReady ?? true };
  const v = opts.vault === undefined ? vault() : opts.vault;
  const svc = new CredentialsService(repo as never, validator as never, strategy as never, audit as never, db as never, v);
  return { svc, repo, validator, strategy, audit, vault: v, getRow: () => row };
}

describe('CredentialsService.connect', () => {
  it('validates, stores ciphertext (not plaintext), hot-swaps the strategy, and audits', async () => {
    const { svc, repo, strategy, audit, vault: v, getRow } = setup();
    const status = await svc.connect(KEY, SECRET, '203.0.113.9');
    expect(status.connected).toBe(true);
    expect(status.keyHint).toBe(KEY.slice(-4));
    expect(strategy.configure).toHaveBeenCalledWith(KEY, SECRET);
    const stored = getRow()!;
    expect(stored.apiKeyEnc.toString('latin1')).not.toContain(KEY);
    expect(v!.decrypt(stored.apiKeyEnc)).toBe(KEY);
    expect(v!.decrypt(stored.apiSecretEnc)).toBe(SECRET);
    expect(stored.masterKeyId).toBe(v!.keyId);
    expect(repo.put).toHaveBeenCalledTimes(1);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.exchange.connect', outcome: 'ok', ip: '203.0.113.9' }));
  });

  it('never returns or audits the key or secret', async () => {
    const { svc, audit } = setup();
    const status = await svc.connect(KEY, SECRET, null);
    expect(JSON.stringify(status)).not.toContain(KEY);
    expect(JSON.stringify(status)).not.toContain(SECRET);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(KEY);
    expect(JSON.stringify(audit.record.mock.calls)).not.toContain(SECRET);
  });

  it('warns when the key is not IP-restricted', async () => {
    const { svc } = setup({ validate: jest.fn(async () => ({ ...PERMS, ipRestricted: false })) });
    expect((await svc.connect(KEY, SECRET, null)).warning).toMatch(/not restricted to specific IP/);
  });

  it.each([
    ['non-string key', 42, SECRET],
    ['short key', 'abc', SECRET],
    ['key with symbols', 'A'.repeat(63) + '!', SECRET],
    ['missing secret', KEY, undefined],
  ])('rejects malformed input (%s) before calling Binance', async (_l, k, s) => {
    const { svc, validator } = setup();
    await expect(svc.connect(k, s, null)).rejects.toBeInstanceOf(BadRequestException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 503 master_key_missing when the server has no encryption key', async () => {
    const { svc, validator } = setup({ vault: null });
    await expect(svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 503 database_unavailable when Postgres is down', async () => {
    const { svc, validator } = setup({ dbReady: false });
    await expect(svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(validator.validate).not.toHaveBeenCalled();
  });

  it('returns 422 and stores nothing when the key can withdraw', async () => {
    const validate = jest.fn().mockRejectedValue(new KeyValidationError('withdrawals_enabled', 'can withdraw'));
    const { svc, repo, strategy, audit } = setup({ validate });
    await expect(svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(repo.put).not.toHaveBeenCalled();
    expect(strategy.configure).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rejected' }));
  });

  it('returns 502 when Binance is unreachable', async () => {
    const validate = jest.fn().mockRejectedValue(new KeyValidationError('binance_unreachable', 'down'));
    await expect(setup({ validate }).svc.connect(KEY, SECRET, null)).rejects.toBeInstanceOf(BadGatewayException);
  });
});

describe('CredentialsService status / boot / disconnect', () => {
  it('reports not connected when nothing is stored', async () => {
    const status = await setup().svc.status();
    expect(status).toMatchObject({ connected: false, keyHint: null, ready: { database: true, masterKey: true } });
  });

  it('reports readiness flags without touching the DB when it is down', async () => {
    const { svc, repo } = setup({ dbReady: false, vault: null });
    expect(await svc.status()).toMatchObject({ connected: false, ready: { database: false, masterKey: false } });
    expect(repo.get).not.toHaveBeenCalled();
  });

  it('onModuleInit loads stored credentials into the strategy', async () => {
    const a = setup();
    await a.svc.connect(KEY, SECRET, null);
    // Fresh strategy, same repo + vault: simulates a process restart.
    const strategy = { isConfigured: false, configure: jest.fn(), disconnect: jest.fn() };
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, strategy as never, a.audit as never, { isReady: true } as never, a.vault);
    await svc2.onModuleInit();
    expect(strategy.configure).toHaveBeenCalledWith(KEY, SECRET);
  });

  it('onModuleInit refuses credentials encrypted with a different master key', async () => {
    const a = setup();
    await a.svc.connect(KEY, SECRET, null);
    const strategy = { isConfigured: false, configure: jest.fn(), disconnect: jest.fn() };
    const svc2 = new CredentialsService(a.repo as never, a.validator as never, strategy as never, a.audit as never, { isReady: true } as never, vault());
    await svc2.onModuleInit();
    expect(strategy.configure).not.toHaveBeenCalled();
  });

  it('onModuleInit does nothing (and does not throw) without a vault or database', async () => {
    const { svc, repo } = setup({ vault: null });
    await expect(svc.onModuleInit()).resolves.toBeUndefined();
    expect(repo.get).not.toHaveBeenCalled();
  });

  it('disconnect deletes the row, clears the strategy and audits', async () => {
    const { svc, repo, strategy, audit } = setup();
    await svc.connect(KEY, SECRET, null);
    const status = await svc.disconnect('203.0.113.9');
    expect(repo.delete).toHaveBeenCalledWith('binance');
    expect(strategy.disconnect).toHaveBeenCalled();
    expect(status.connected).toBe(false);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.exchange.disconnect' }));
  });
});
```

```ts
// src/app/settings/settings.controller.spec.ts
import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { LimitsValidationError } from './limits';
import { SettingsController } from './settings.controller';

const req = { headers: { 'x-real-ip': '203.0.113.9' } };

function make() {
  const credentials = { status: jest.fn(), connect: jest.fn(async () => ({ connected: true })), disconnect: jest.fn(async () => ({ connected: false })) };
  const limits = { get: jest.fn(async () => ({ symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 })), put: jest.fn() };
  const audit = { recent: jest.fn(async () => []), record: jest.fn(async () => undefined) };
  return { c: new SettingsController(credentials as never, limits as never, audit as never), credentials, limits, audit };
}

describe('SettingsController', () => {
  it('refuses any request that tries to set a base URL', async () => {
    const { c, credentials } = make();
    await expect(c.connect({ apiKey: 'a', apiSecret: 'b', baseUrl: 'https://testnet.binance.vision' } as never, req)).rejects.toBeInstanceOf(BadRequestException);
    expect(credentials.connect).not.toHaveBeenCalled();
  });

  it('passes key, secret and the real client IP to the service', async () => {
    const { c, credentials } = make();
    await c.connect({ apiKey: 'k', apiSecret: 's' } as never, req);
    expect(credentials.connect).toHaveBeenCalledWith('k', 's', '203.0.113.9');
  });

  it('turns limit validation errors into 400 and audits the change on success', async () => {
    const { c, limits, audit } = make();
    limits.put.mockRejectedValueOnce(new LimitsValidationError('bad'));
    await expect(c.putLimits({}, req)).rejects.toBeInstanceOf(BadRequestException);
    limits.put.mockResolvedValueOnce({ symbols: ['BTCUSDT'], maxOrderUsd: 10, maxDailyUsd: 20 });
    await c.putLimits({}, req);
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'settings.limits.update', outcome: 'ok' }));
  });

  it('turns a missing database into 503 for limits', async () => {
    const { c, limits } = make();
    limits.get.mockRejectedValueOnce(new DatabaseUnavailableError());
    await expect(c.getLimits()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('lists only settings.* audit entries', async () => {
    const { c, audit } = make();
    await c.recentChanges();
    expect(audit.recent).toHaveBeenCalledWith(20, 'settings.');
  });
});
```

- [ ] **Step 2: Run to see them fail** — `npx jest -c jest.backend.config.js src/app/settings/credentials.service.spec.ts src/app/settings/settings.controller.spec.ts` → FAIL, modules not found.

- [ ] **Step 3: Implement**

```ts
// src/app/settings/credentials.service.ts
import {
  BadGatewayException, BadRequestException, Inject, Injectable, Logger, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { BinanceExecutionStrategy } from '../execution/binance-execution.strategy';
import { AuditService } from './audit.service';
import { CREDENTIAL_VAULT, CredentialVault } from './credential-vault';
import { CredentialsRepository } from './credentials.repository';
import { ExchangeKeyValidator, KeyPermissions, KeyValidationError } from './exchange-key-validator';

const EXCHANGE = 'binance';
const KEY_RE = /^[A-Za-z0-9]{32,128}$/;

export interface ExchangeStatus {
  exchange: 'binance';
  connected: boolean;
  keyHint: string | null;
  verifiedAt: string | null;
  permissions: KeyPermissions | null;
  ready: { database: boolean; masterKey: boolean };
  warning?: string;
}

@Injectable()
export class CredentialsService implements OnModuleInit {
  private readonly logger = new Logger(CredentialsService.name);

  constructor(
    private readonly repo: CredentialsRepository,
    private readonly validator: ExchangeKeyValidator,
    private readonly strategy: BinanceExecutionStrategy,
    private readonly audit: AuditService,
    private readonly db: DatabaseService,
    @Inject(CREDENTIAL_VAULT) private readonly vault: CredentialVault | null,
  ) {}

  /** Load stored credentials into the trading code on boot. Never throws. */
  async onModuleInit(): Promise<void> {
    if (!this.vault || !this.db.isReady) {
      this.logger.warn('Credential storage unavailable (no ARB_MASTER_KEY or no database) — trading stays disabled.');
      return;
    }
    try {
      const stored = await this.repo.get(EXCHANGE);
      if (!stored) {
        this.logger.log('No exchange credentials stored yet — connect Binance in Settings.');
        return;
      }
      if (stored.masterKeyId !== this.vault.keyId) {
        this.logger.error('Stored credentials were encrypted with a different master key and cannot be used. Re-enter them in Settings.');
        return;
      }
      this.strategy.configure(this.vault.decrypt(stored.apiKeyEnc), this.vault.decrypt(stored.apiSecretEnc));
      this.logger.log(`Binance credentials loaded (key ending ${stored.keyHint})`);
    } catch (err) {
      this.logger.error(`Could not load stored credentials: ${(err as Error).message}`);
    }
  }

  async status(): Promise<ExchangeStatus> {
    const ready = { database: this.db.isReady, masterKey: this.vault !== null };
    if (!ready.database || !ready.masterKey) {
      return { exchange: EXCHANGE, connected: false, keyHint: null, verifiedAt: null, permissions: null, ready };
    }
    const stored = await this.repo.get(EXCHANGE);
    const usable = !!stored && stored.masterKeyId === this.vault!.keyId && this.strategy.isConfigured;
    return {
      exchange: EXCHANGE,
      connected: usable,
      keyHint: stored?.keyHint ?? null,
      verifiedAt: stored ? stored.verifiedAt.toISOString() : null,
      permissions: stored?.permissions ?? null,
      ready,
    };
  }

  async connect(apiKey: unknown, apiSecret: unknown, ip: string | null): Promise<ExchangeStatus> {
    if (typeof apiKey !== 'string' || typeof apiSecret !== 'string') {
      throw new BadRequestException({ code: 'invalid_input', message: 'apiKey and apiSecret are required.' });
    }
    const key = apiKey.trim();
    const secret = apiSecret.trim();
    if (!KEY_RE.test(key) || !KEY_RE.test(secret)) {
      throw new BadRequestException({ code: 'invalid_input', message: 'The API key and secret must each be 32–128 letters and digits, exactly as Binance shows them.' });
    }
    if (!this.vault) {
      throw new ServiceUnavailableException({ code: 'master_key_missing', message: 'The server has no encryption key configured (ARB_MASTER_KEY), so keys cannot be stored.' });
    }
    if (!this.db.isReady) {
      throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable, so keys cannot be stored.' });
    }

    let permissions: KeyPermissions;
    try {
      permissions = await this.validator.validate(key, secret);
    } catch (err) {
      if (err instanceof KeyValidationError) {
        await this.audit.record({ ip, action: 'settings.exchange.connect', outcome: 'rejected', detail: { code: err.code } });
        if (err.code === 'binance_unreachable') {
          throw new BadGatewayException({ code: err.code, message: err.message });
        }
        throw new UnprocessableEntityException({ code: err.code, message: err.message });
      }
      throw err;
    }

    await this.repo.put({
      exchange: EXCHANGE,
      apiKeyEnc: this.vault.encrypt(key),
      apiSecretEnc: this.vault.encrypt(secret),
      keyHint: key.slice(-4),
      masterKeyId: this.vault.keyId,
      permissions,
      verifiedAt: new Date(),
    });
    this.strategy.configure(key, secret);
    await this.audit.record({
      ip,
      action: 'settings.exchange.connect',
      outcome: 'ok',
      detail: { keyHint: key.slice(-4), ipRestricted: permissions.ipRestricted },
    });

    const status = await this.status();
    return permissions.ipRestricted
      ? status
      : {
          ...status,
          warning:
            "This key is not restricted to specific IP addresses. Restrict it to this server's IP address in Binance so a leaked key cannot be used from anywhere else.",
        };
  }

  async disconnect(ip: string | null): Promise<ExchangeStatus> {
    if (this.db.isReady) await this.repo.delete(EXCHANGE);
    this.strategy.disconnect();
    await this.audit.record({ ip, action: 'settings.exchange.disconnect', outcome: 'ok' });
    return this.status();
  }
}
```

```ts
// src/app/settings/settings.controller.ts
import {
  BadRequestException, Body, Controller, Delete, Get, Put, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { AuditService } from './audit.service';
import { clientIp, RequestLike } from './client-ip';
import { CredentialsService } from './credentials.service';
import { LimitsValidationError } from './limits';
import { LimitsService } from './limits.service';

function dbDown(err: unknown): never {
  if (err instanceof DatabaseUnavailableError) {
    throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable.' });
  }
  throw err;
}

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly limits: LimitsService,
    private readonly audit: AuditService,
  ) {}

  @Get('exchange')
  status() {
    return this.credentials.status().catch(dbDown);
  }

  @Put('exchange')
  connect(@Body() body: { apiKey?: unknown; apiSecret?: unknown; baseUrl?: unknown }, @Req() req: RequestLike) {
    if (body && typeof body === 'object' && 'baseUrl' in body) {
      throw new BadRequestException({
        code: 'base_url_not_allowed',
        message: 'The exchange endpoint is fixed to Binance mainnet and cannot be changed.',
      });
    }
    return this.credentials.connect(body?.apiKey, body?.apiSecret, clientIp(req)).catch(dbDown);
  }

  @Delete('exchange')
  disconnect(@Req() req: RequestLike) {
    return this.credentials.disconnect(clientIp(req)).catch(dbDown);
  }

  @Get('limits')
  getLimits() {
    return this.limits.get().catch(dbDown);
  }

  @Put('limits')
  async putLimits(@Body() body: unknown, @Req() req: RequestLike) {
    try {
      const limits = await this.limits.put(body);
      await this.audit.record({ ip: clientIp(req), action: 'settings.limits.update', outcome: 'ok', detail: { ...limits } });
      return limits;
    } catch (err) {
      if (err instanceof LimitsValidationError) {
        throw new BadRequestException({ code: 'invalid_limits', message: err.message });
      }
      return dbDown(err);
    }
  }

  @Get('audit')
  recentChanges() {
    return this.audit.recent(20, 'settings.');
  }
}
```

```ts
// src/app/settings/settings.module.ts
import { Module } from '@nestjs/common';
import { ExecutionModule } from '../execution/execution.module';
import { CredentialsService } from './credentials.service';
import { SettingsController } from './settings.controller';
import { SettingsCoreModule } from './settings-core.module';

@Module({
  imports: [SettingsCoreModule, ExecutionModule],
  controllers: [SettingsController],
  providers: [CredentialsService],
  exports: [CredentialsService],
})
export class SettingsModule {}
```

- [ ] **Step 4: Run to see them pass** — `npx jest -c jest.backend.config.js src/app/settings` → all settings specs pass.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output (the strategy now has `disconnect`; `ExecutionModule` still compiles because it is unchanged until Task 13).

---

### Task 13: The single order choke point (GuardrailService, ExecutionService, controllers, modules)

**Files:**
- Create: `src/app/execution/guardrail.service.ts`
- Rewrite: `src/app/execution/execution.service.ts`, `execution.controller.ts`, `execution.module.ts`
- Modify: `src/app/trades/trades.controller.ts` (place/cancel only here), `src/app/app.module.ts`, `shared-types/src/lib/trading-types.ts` (`PlaceOrderRequest`)
- Test: `src/app/execution/guardrail.service.spec.ts`, `src/app/execution/execution.service.spec.ts`

- [ ] **Step 1: Shared type** — in `shared-types/src/lib/trading-types.ts` replace `interface PlaceOrderRequest` with:

```ts
export interface PlaceOrderRequest {
  /** Optional; when present it must be `binance` (the only execution venue). */
  exchange?: ExchangeType;
  /** Exact Binance spot symbol, e.g. BTCUSDT. Required; validated against the allowlist. */
  symbol: string;
  side: OrderSide;
  size: number;
  price?: number;
  type?: OrderType;
  route?: string;
}
```
Rebuild: from `arb-monitor/shared-types/`: `npx tsc src/index.ts --ignoreConfig --outDir dist/shared-types/src --declaration --module commonjs --target es2015 --esModuleInterop --skipLibCheck`.

- [ ] **Step 2: Write the failing tests**

```ts
// src/app/execution/guardrail.service.spec.ts
import { DEFAULT_LIMITS } from '../settings/limits';
import { GuardrailService } from './guardrail.service';

const ticker = (over: Record<string, unknown> = {}) => ({
  symbol: 'BTCUSDT', bidPrice: 59990, askPrice: 60010, receivedAt: Date.now(), ...over,
});

function make(opts: { ticker?: unknown; spent?: number } = {}) {
  const limits = { get: jest.fn(async () => DEFAULT_LIMITS) };
  const db = { dailyNotionalSince: jest.fn(async () => opts.spent ?? 0) };
  const market = { getTickerSnapshot: jest.fn(() => (opts.ticker === undefined ? ticker() : opts.ticker)) };
  return { svc: new GuardrailService(limits as never, db as never, market as never), db, market };
}

const buy = { symbol: 'BTCUSDT', side: 'buy' as const, type: 'market' as const, size: 0.002 };

describe('GuardrailService', () => {
  it('prices a market buy from the live best ask', async () => {
    const r = await make().svc.check(buy);
    expect(r.allowed).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(0.002 * 60010, 6);
  });

  it('prices a market sell from the live best bid', async () => {
    const r = await make().svc.check({ ...buy, side: 'sell' });
    expect(r.notionalUsd).toBeCloseTo(0.002 * 59990, 6);
  });

  it('refuses to guess when the ticker is stale', async () => {
    const r = await make({ ticker: ticker({ receivedAt: Date.now() - 60_000 }) }).svc.check(buy);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/No fresh reference price/);
  });

  it('refuses to guess when the ticker is for a different symbol or missing', async () => {
    expect((await make({ ticker: ticker({ symbol: 'ETHUSDT' }) }).svc.check(buy)).allowed).toBe(false);
    expect((await make({ ticker: null }).svc.check(buy)).allowed).toBe(false);
  });

  it('applies today\'s accepted total from the ledger', async () => {
    const { svc, db } = make({ spent: 950 });
    const r = await svc.check(buy);
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/daily limit/);
    expect(db.dailyNotionalSince).toHaveBeenCalledTimes(1);
    expect(db.dailyNotionalSince.mock.calls[0][0]).toBeInstanceOf(Date);
  });
});
```

```ts
// src/app/execution/execution.service.spec.ts
import {
  BadGatewayException, BadRequestException, ConflictException,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { ExecutionService } from './execution.service';

const filled = async (order: any) => ({
  order: { ...order, status: 'filled', filledSize: order.size, avgFillPrice: 60000, fills: [] },
  fill: undefined,
});

function setup(over: { strategy?: Record<string, unknown>; guardrails?: Record<string, unknown> } = {}) {
  const strategy = {
    isConfigured: true,
    execute: jest.fn(filled),
    cancel: jest.fn(async () => null),
    getOrder: jest.fn(),
    getOpenOrders: jest.fn(async () => []),
    getAccountBalance: jest.fn(async () => []),
    getRecentTrades: jest.fn(async () => []),
    ...over.strategy,
  };
  const gateway = { broadcastOrder: jest.fn(), broadcastFill: jest.fn() };
  const db = {
    isReady: false,
    saveOrder: jest.fn(async () => undefined),
    saveFill: jest.fn(async () => undefined),
    loadFills: jest.fn(async () => []),
  };
  const guardrails = {
    check: jest.fn(async () => ({ allowed: true, violations: [], notionalUsd: 120 })),
    ...over.guardrails,
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new ExecutionService(strategy as never, gateway as never, db as never, guardrails as never, audit as never);
  return { service, strategy, gateway, db, guardrails, audit };
}

const valid = { exchange: 'binance', symbol: 'BTCUSDT', side: 'buy' as const, type: 'market' as const, size: 0.002 };

describe('ExecutionService.placeOrder', () => {
  it('rejects any exchange other than binance (400) and never reaches Binance', async () => {
    const { service, strategy, guardrails } = setup();
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toBeInstanceOf(BadRequestException);
    expect(guardrails.check).not.toHaveBeenCalled();
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('requires an explicit symbol (400)', async () => {
    const { service, strategy } = setup();
    await expect(service.placeOrder({ ...valid, symbol: undefined })).rejects.toBeInstanceOf(BadRequestException);
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('returns 409 exchange_not_connected when no keys are connected', async () => {
    const { service, strategy, guardrails, audit } = setup({ strategy: { isConfigured: false } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(ConflictException);
    expect(guardrails.check).not.toHaveBeenCalled();
    expect(strategy.execute).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.place', outcome: 'rejected' }));
  });

  it('returns 422 with the violations when guardrails deny, and does not execute', async () => {
    const check = jest.fn(async () => ({ allowed: false, violations: ['too big'], notionalUsd: 999 }));
    const { service, strategy, audit } = setup({ guardrails: { check } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(UnprocessableEntityException);
    expect(strategy.execute).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'rejected', detail: expect.objectContaining({ violations: ['too big'] }) }));
  });

  it('returns 503 and sends nothing when the database is down', async () => {
    const check = jest.fn().mockRejectedValue(new DatabaseUnavailableError());
    const { service, strategy } = setup({ guardrails: { check } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('executes a valid order with an explicit symbol, persists it with its notional, and audits', async () => {
    const { service, strategy, db, gateway, audit } = setup();
    const result = await service.placeOrder(valid, { ip: '203.0.113.9' });
    expect(strategy.execute).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 }));
    expect(result.order.status).toBe('filled');
    expect(db.saveOrder).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'binance', symbol: 'BTCUSDT', status: 'filled', notionalUsd: 120 }));
    expect(gateway.broadcastOrder).toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.place', outcome: 'ok', ip: '203.0.113.9' }));
  });

  it('records a definitive Binance rejection as failed without counting it, and returns 502', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('Binance POST /api/v3/order → HTTP 400: {"code":-1013}'));
    const { service, db, audit } = setup({ strategy: { execute } });
    await expect(service.placeOrder(valid)).rejects.toBeInstanceOf(BadGatewayException);
    const saved = db.saveOrder.mock.calls[0][0] as any;
    expect(saved.status).toBe('failed');
    expect(saved.notionalUsd).toBeUndefined();
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ outcome: 'error' }));
  });

  it('records an UNCONFIRMED failure as unknown WITH its notional so the daily limit cannot undercount', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('fetch failed'));
    const { service, db } = setup({ strategy: { execute } });
    await expect(service.placeOrder(valid)).rejects.toThrow(/may or may not have been placed/);
    const saved = db.saveOrder.mock.calls[0][0] as any;
    expect(saved.status).toBe('unknown');
    expect(saved.notionalUsd).toBe(120);
  });

  it('runs concurrent placements one at a time', async () => {
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const execute = jest
      .fn()
      .mockImplementationOnce(async (o: any) => { await gate; return filled(o); })
      .mockImplementation(filled);
    const { service, guardrails } = setup({ strategy: { execute } });
    const first = service.placeOrder(valid);
    const second = service.placeOrder(valid);
    await new Promise((r) => setImmediate(r));
    expect(guardrails.check).toHaveBeenCalledTimes(1); // the second waits for the first
    release();
    await Promise.all([first, second]);
    expect(guardrails.check).toHaveBeenCalledTimes(2);
  });
});

describe('ExecutionService read/cancel paths', () => {
  it.each(['getAccountBalance', 'getOpenOrders', 'getRecentTrades'] as const)('%s returns 409 when not connected', async (method) => {
    const { service } = setup({ strategy: { isConfigured: false } });
    await expect((service as any)[method]()).rejects.toBeInstanceOf(ConflictException);
  });

  it('cancel returns 409 when not connected and audits otherwise', async () => {
    await expect(setup({ strategy: { isConfigured: false } }).service.cancelOrder('1')).rejects.toBeInstanceOf(ConflictException);
    const { service, audit } = setup();
    await service.cancelOrder('1', { ip: '203.0.113.9' });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'order.cancel' }));
  });
});
```

- [ ] **Step 3: Run to see them fail** — `npx jest -c jest.backend.config.js src/app/execution/guardrail.service.spec.ts src/app/execution/execution.service.spec.ts` → FAIL (module/constructor mismatch).

- [ ] **Step 4: Implement `guardrail.service.ts`**

```ts
// src/app/execution/guardrail.service.ts
import { Injectable } from '@nestjs/common';
import { appConfig } from '../config';
import { DatabaseService } from '../database/database.service';
import { MarketStreamService } from '../market/market-stream.service';
import { LimitsService } from '../settings/limits.service';
import { dailyWindowStart } from './daily-window';
import { evaluateOrder, GuardInput, GuardResult } from './guardrail';

@Injectable()
export class GuardrailService {
  constructor(
    private readonly limits: LimitsService,
    private readonly db: DatabaseService,
    private readonly market: MarketStreamService,
  ) {}

  /** Throws DatabaseUnavailableError when limits or the ledger cannot be read (fail closed). */
  async check(input: GuardInput): Promise<GuardResult> {
    const limits = await this.limits.get();
    const spentTodayUsd = await this.db.dailyNotionalSince(dailyWindowStart(new Date()));
    return evaluateOrder(input, { limits, referencePrice: this.referencePrice(input), spentTodayUsd });
  }

  /** Best ask (buy) / bid (sell) from the live feed, or null if missing, stale or for another symbol. */
  private referencePrice(input: GuardInput): number | null {
    const t = this.market.getTickerSnapshot();
    if (!t || t.symbol !== input.symbol) return null;
    const fresh = t.receivedAt !== undefined && Date.now() - t.receivedAt <= appConfig.feedStaleAfterMs;
    if (!fresh) return null;
    const price = input.side === 'buy' ? t.askPrice : t.bidPrice;
    return Number.isFinite(price) && price > 0 ? price : null;
  }
}
```

- [ ] **Step 5: Rewrite `execution.service.ts`** (Read the current file first; the `onModuleInit` restore block and the read helpers are preserved)

```ts
// src/app/execution/execution.service.ts
import {
  BadGatewayException, BadRequestException, ConflictException, Injectable, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { ExecutionResult, Order, OrderSide, OrderType } from '@arb-monitor/shared-types';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import { AuditService } from '../settings/audit.service';
import { ExecutionStrategy } from './execution.strategy';
import { GuardrailService } from './guardrail.service';
import { OrderRequestError, parseOrderRequest } from './order-request';
import { WsEventsGateway } from './ws-events.gateway';

export interface PlaceOrderParams {
  exchange?: string;
  symbol?: string;
  side: OrderSide;
  size: number;
  price?: number;
  type?: OrderType;
}

export interface RequestContext {
  ip?: string | null;
}

const NOT_CONNECTED = {
  code: 'exchange_not_connected',
  message: 'Connect Binance in Settings before placing orders.',
};

@Injectable()
export class ExecutionService implements OnModuleInit {
  private readonly orders = new Map<string, Order>();
  private readonly fills: any[] = [];
  /** Serialises placements: no two orders race the daily-limit check. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly strategy: ExecutionStrategy,
    private readonly wsGateway: WsEventsGateway,
    private readonly db: DatabaseService,
    private readonly guardrails: GuardrailService,
    private readonly audit: AuditService,
  ) { }

  /** Restore persisted fills from PostgreSQL so history survives restarts. */
  async onModuleInit(): Promise<void> {
    if (!this.db.isReady) return;
    try {
      const persisted = (await this.db.loadFills(200)) as Array<Record<string, unknown>>;
      // loadFills returns newest-first; reverse so in-memory order is chronological
      for (const f of persisted.reverse()) {
        this.fills.push({
          id: String(f.id),
          orderId: String(f.orderId),
          exchange: String(f.exchange),
          symbol: f.symbol ? String(f.symbol) : undefined,
          side: String(f.side),
          price: Number(f.price),
          size: Number(f.size),
          fee: Number(f.fee ?? 0),
          feeAsset: f.feeAsset ? String(f.feeAsset) : undefined,
          timestamp: String(f.filledAt),
        });
      }
      if (persisted.length > 0) {
        // eslint-disable-next-line no-console
        console.log(`[ExecutionService] Restored ${persisted.length} fills from PostgreSQL`);
      }
    } catch {
      /* non-fatal */
    }
  }

  /** The single choke point for placing an order. Everything else must go through here. */
  placeOrder(params: PlaceOrderParams, ctx: RequestContext = {}): Promise<ExecutionResult> {
    const run = this.tail.then(() => this.placeOrderNow(params, ctx));
    this.tail = run.catch(() => undefined);
    return run;
  }

  private async placeOrderNow(params: PlaceOrderParams, ctx: RequestContext): Promise<ExecutionResult> {
    const ip = ctx.ip ?? null;

    let req;
    try {
      req = parseOrderRequest(params);
    } catch (err) {
      if (err instanceof OrderRequestError) {
        await this.audit.record({ ip, action: 'order.place', outcome: 'rejected', detail: { code: err.code } });
        throw new BadRequestException({ code: err.code, message: err.message });
      }
      throw err;
    }

    if (!this.strategy.isConfigured) {
      await this.audit.record({ ip, action: 'order.place', outcome: 'rejected', detail: { code: NOT_CONNECTED.code, symbol: req.symbol } });
      throw new ConflictException(NOT_CONNECTED);
    }

    let guard;
    try {
      guard = await this.guardrails.check({
        symbol: req.symbol, side: req.side, type: req.type, size: req.size, limitPrice: req.price,
      });
    } catch (err) {
      if (err instanceof DatabaseUnavailableError) {
        throw new ServiceUnavailableException({
          code: 'database_unavailable',
          message: 'Order checks are unavailable because the database is down. No order was sent.',
        });
      }
      throw err;
    }
    if (!guard.allowed) {
      await this.audit.record({
        ip, action: 'order.place', outcome: 'rejected',
        detail: { symbol: req.symbol, side: req.side, size: req.size, violations: guard.violations },
      });
      throw new UnprocessableEntityException({
        code: 'order_limits_exceeded',
        message: guard.violations.join('; '),
        violations: guard.violations,
      });
    }

    const now = new Date().toISOString();
    const order: Order = {
      id: `ord_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      exchange: 'binance',
      symbol: req.symbol,
      side: req.side,
      type: req.type,
      size: req.size,
      price: req.price,
      status: 'pending',
      requestedSize: req.size,
      filledSize: 0,
      createdAt: now,
      updatedAt: now,
      fills: [],
    };
    this.orders.set(order.id, order);

    try {
      const result = await this.strategy.execute(order);
      this.wsGateway.broadcastOrder(result.order);

      await this.db.saveOrder({
        id: result.order.id,
        exchange: 'binance',
        symbol: req.symbol,
        side: result.order.side,
        type: result.order.type,
        size: result.order.size,
        price: result.order.price,
        status: result.order.status,
        requestedSize: result.order.requestedSize,
        filledSize: result.order.filledSize,
        avgFillPrice: result.order.avgFillPrice,
        notionalUsd: guard.notionalUsd ?? undefined,
      });

      if (result.fill) {
        this.fills.push(result.fill);
        this.wsGateway.broadcastFill(result.fill);
        await this.db.saveFill({
          id: result.fill.id ?? `fill_${result.order.id}`,
          orderId: result.order.id,
          exchange: result.fill.exchange ?? 'binance',
          symbol: req.symbol,
          side: result.fill.side ?? result.order.side,
          price: result.fill.price,
          size: result.fill.size,
          fee: result.fill.fee,
          feeAsset: result.fill.feeAsset,
        });
      }

      await this.audit.record({
        ip, action: 'order.place', outcome: 'ok',
        detail: {
          orderId: result.order.id, symbol: req.symbol, side: req.side, type: req.type,
          size: req.size, notionalUsd: guard.notionalUsd, status: result.order.status,
        },
      });
      return result;
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      // HTTP 4xx from Binance = definitive rejection. Anything else (timeout, 5xx, network)
      // is ambiguous: the order may exist, so it still counts toward the daily limit.
      const definitive = /HTTP 4\d\d/.test(message);
      order.status = 'failed';
      order.reason = definitive ? message.slice(0, 300) : 'Not confirmed by Binance — it may have been placed';
      order.updatedAt = new Date().toISOString();
      this.wsGateway.broadcastOrder(order);

      await this.db.saveOrder({
        id: order.id, exchange: 'binance', symbol: req.symbol, side: order.side, type: order.type,
        size: order.size, price: order.price,
        status: definitive ? 'failed' : 'unknown',
        requestedSize: order.requestedSize, filledSize: order.filledSize,
        notionalUsd: definitive ? undefined : guard.notionalUsd ?? undefined,
      });
      await this.audit.record({
        ip, action: 'order.place', outcome: 'error',
        detail: { symbol: req.symbol, side: req.side, size: req.size, definitive, message: message.slice(0, 200) },
      });

      throw new BadGatewayException({
        code: definitive ? 'exchange_rejected' : 'exchange_unconfirmed',
        message: definitive
          ? `Binance rejected the order: ${message.slice(0, 250)}`
          : 'Binance did not confirm the order. It may or may not have been placed — check your Binance open orders and trade history before retrying.',
      });
    }
  }

  async cancelOrder(orderId: string, ctx: RequestContext = {}): Promise<Order | null> {
    this.requireConnected();
    const result = await this.strategy.cancel(orderId);
    if (result) this.wsGateway.broadcastOrder(result);
    await this.audit.record({ ip: ctx.ip ?? null, action: 'order.cancel', outcome: result ? 'ok' : 'error', detail: { orderId } });
    return result;
  }

  getOrder(id: string): Order | undefined {
    return this.orders.get(id);
  }

  async getOpenOrders(exchange?: string): Promise<Order[]> {
    this.requireConnected();
    return this.strategy.getOpenOrders(exchange as never);
  }

  /** Live Binance account balances (wallet view). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    this.requireConnected();
    const s = this.strategy as unknown as {
      getAccountBalance?: () => Promise<Array<{ asset: string; free: number; locked: number }>>;
    };
    return s.getAccountBalance ? s.getAccountBalance() : [];
  }

  /** Live Binance trade history for the default symbol. */
  async getRecentTrades(limit = 20): Promise<unknown[]> {
    this.requireConnected();
    const s = this.strategy as unknown as { getRecentTrades?: (limit?: number) => Promise<unknown[]> };
    return s.getRecentTrades ? s.getRecentTrades(limit) : [];
  }

  getAllFills(): any[] {
    return [...this.fills].reverse();
  }

  isLiveConfigured(): boolean {
    return this.strategy.isConfigured;
  }

  private requireConnected(): void {
    if (!this.strategy.isConfigured) throw new ConflictException(NOT_CONNECTED);
  }
}
```

- [ ] **Step 6: Rewrite `execution.controller.ts`**

```ts
// src/app/execution/execution.controller.ts
import { Controller, Get, Param, Body, Post, Query, Req } from '@nestjs/common';
import type { PlaceOrderRequest } from '@arb-monitor/shared-types';
import { clientIp, RequestLike } from '../settings/client-ip';
import { ExecutionService } from './execution.service';

@Controller('execution')
export class ExecutionController {
  constructor(private readonly executionService: ExecutionService) { }

  /** Live Binance account balances — the "Binance panel" wallet view. */
  @Get('account')
  getAccount() {
    return this.executionService.getAccountBalance();
  }

  /** Live Binance trade history for the default symbol. */
  @Get('my-trades')
  getMyTrades(@Query('limit') limit?: string) {
    const n = limit ? parseInt(limit, 10) : 20;
    return this.executionService.getRecentTrades(Number.isFinite(n) ? n : 20);
  }

  @Get('orders')
  listOrders(@Query('exchange') exchange?: string) {
    return this.executionService.getOpenOrders(exchange);
  }

  @Get('orders/:id')
  getOrder(@Param('id') id: string) {
    const order = this.executionService.getOrder(id);
    if (!order) return { message: 'Order not found', id };
    return order;
  }

  /** Whether Binance credentials are connected (never exposes them). */
  @Get('config')
  status() {
    return { configured: this.executionService.isLiveConfigured() };
  }

  @Post('place')
  async placeOrder(@Body() body: PlaceOrderRequest, @Req() req: RequestLike) {
    const result = await this.executionService.placeOrder(body, { ip: clientIp(req) });
    return { order: result.order, fill: result.fill ?? null };
  }

  @Post('cancel/:id')
  async cancelOrder(@Param('id') id: string, @Req() req: RequestLike) {
    const result = await this.executionService.cancelOrder(id, { ip: clientIp(req) });
    return { order: result ?? { id, status: 'not_found' } };
  }
}
```

- [ ] **Step 7: Rewrite `execution.module.ts`** (removes `ExecutionConfigController`, `POST /execution/config`, and the env-key factory)

```ts
// src/app/execution/execution.module.ts
import { Module } from '@nestjs/common';
import { MarketStreamModule } from '../market/market-stream.module';
import { SettingsCoreModule } from '../settings/settings-core.module';
import { BinanceExecutionStrategy } from './binance-execution.strategy';
import { ExecutionController } from './execution.controller';
import { ExecutionService } from './execution.service';
import { ExecutionStrategy } from './execution.strategy';
import { GuardrailService } from './guardrail.service';
import { WsEventsGateway } from './ws-events.gateway';

/**
 * Credentials come from the database (SettingsModule/CredentialsService), never from
 * environment variables. Module graph: Settings → Execution → SettingsCore (no cycle).
 */
@Module({
  imports: [SettingsCoreModule, MarketStreamModule],
  controllers: [ExecutionController],
  providers: [
    ExecutionService,
    WsEventsGateway,
    BinanceExecutionStrategy,
    GuardrailService,
    { provide: ExecutionStrategy, useExisting: BinanceExecutionStrategy },
  ],
  exports: [ExecutionService, WsEventsGateway, BinanceExecutionStrategy],
})
export class ExecutionModule {}
```

- [ ] **Step 8: Update `trades.controller.ts` place/cancel** — change the imports to add `Req`, `clientIp`, `RequestLike`; replace the two handlers with:

```ts
  @Post('place')
  async placeOrder(@Body() req: PlaceOrderRequest, @Req() http: RequestLike): Promise<Order> {
    const { order } = await this.execution.placeOrder(req, { ip: clientIp(http) });
    return order;
  }

  @Post('cancel/:orderId')
  async cancelOrder(@Param('orderId') orderId: string, @Req() http: RequestLike): Promise<Order | null> {
    return this.execution.cancelOrder(orderId, { ip: clientIp(http) });
  }
```
and the import line `import { Controller, Get, Post, Delete, Body, Param } from '@nestjs/common';` becomes `import { Controller, Get, Post, Body, Param, Req } from '@nestjs/common';` plus `import { clientIp, RequestLike } from '../settings/client-ip';`. (`getStats` is replaced in Task 15.)

- [ ] **Step 9: Wire `SettingsModule` into `app.module.ts`** — add `import { SettingsModule } from './settings/settings.module';` and add `SettingsModule,` to the `imports` array after `PortfolioModule,`.

- [ ] **Step 10: Run to see them pass** — `npx jest -c jest.backend.config.js src/app/execution` → all execution specs pass.

- [ ] **Step 11: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output. If `AutoTradeService`/`TradeExecutorService` report type errors on `placeOrder`'s new signature, they are removed in Task 14 — in that case run Task 14 now and re-check.

---

### Task 14: Delete the dead dual-leg execution code

**Files:**
- Rewrite: `src/app/auto-trade/auto-trade.service.ts`, `auto-trade.module.ts`, `src/app/trade-executor/trade-executor.service.ts`, `trade-executor.module.ts`

Nothing calls `executeArbTrade` (checked: no HTTP route, `AutoTradeController` is not even registered). Both versions send the "sell" leg to the same single Binance account as the "buy" leg, so they can only ever produce a fake arbitrage.

- [ ] **Step 1: Rewrite `auto-trade.service.ts`** (Read it first; config + `evaluate` are kept verbatim, everything that places orders is removed)

```ts
// src/app/auto-trade/auto-trade.service.ts
import { Injectable } from '@nestjs/common';

export interface AutoTradeOpportunity {
  symbol: string;
  buyExchange: string;
  sellExchange: string;
  buyPrice: number;
  sellPrice: number;
  spreadBps: number;
  timestamp: string;
  recommendedSize: number;
  estimatedProfit: number;
}

export interface AutoTradeConfig {
  enabled: boolean;
  minSpreadBps: number;
  maxPositionSize: number;
  maxDailyTrades: number;
  exchanges: string[];
}

/**
 * Informational spread evaluator only. It never places orders: real cross-exchange
 * arbitrage is impossible while Binance is the only execution venue.
 */
@Injectable()
export class AutoTradeService {
  private readonly config: AutoTradeConfig = {
    enabled: false,
    minSpreadBps: 25,
    maxPositionSize: 5,
    maxDailyTrades: 50,
    exchanges: ['binance', 'okx', 'kucoin', 'mexc'],
  };

  getConfig(): AutoTradeConfig {
    return { ...this.config };
  }

  updateConfig(patch: Partial<AutoTradeConfig>): AutoTradeConfig {
    this.config.enabled = patch.enabled ?? this.config.enabled;
    if (patch.minSpreadBps) this.config.minSpreadBps = patch.minSpreadBps;
    if (patch.maxPositionSize) this.config.maxPositionSize = patch.maxPositionSize;
    if (patch.maxDailyTrades) this.config.maxDailyTrades = patch.maxDailyTrades;
    if (patch.exchanges) this.config.exchanges = patch.exchanges;
    return this.getConfig();
  }

  evaluate(observations: Array<{ exchange: string; price: number; symbol: string }>): AutoTradeOpportunity[] {
    const bySymbol = new Map<string, typeof observations>();
    for (const obs of observations) {
      if (!this.config.exchanges.includes(obs.exchange)) continue;
      const key = obs.symbol;
      if (!bySymbol.has(key)) bySymbol.set(key, []);
      bySymbol.get(key)!.push(obs);
    }

    const opportunities: AutoTradeOpportunity[] = [];
    for (const [symbol, rows] of bySymbol.entries()) {
      rows.sort((a, b) => a.price - b.price);
      const bestBid = rows[rows.length - 1]!;
      const bestAsk = rows[0]!;
      if (bestBid.exchange === bestAsk.exchange) continue;

      const spread = bestBid.price - bestAsk.price;
      const spreadBps = (spread / bestAsk.price) * 10_000;

      if (spreadBps >= this.config.minSpreadBps) {
        opportunities.push({
          symbol,
          buyExchange: bestAsk.exchange,
          sellExchange: bestBid.exchange,
          buyPrice: bestAsk.price,
          sellPrice: bestBid.price,
          spreadBps: Math.round(spreadBps * 100) / 100,
          timestamp: new Date().toISOString(),
          recommendedSize: Math.min(this.config.maxPositionSize, Math.floor(spread * 100) / 100),
          estimatedProfit: Math.round(spread * this.config.maxPositionSize * 100) / 100,
        });
      }
    }
    return opportunities;
  }
}
```

```ts
// src/app/auto-trade/auto-trade.module.ts
import { Module } from '@nestjs/common';
import { AutoTradeService } from './auto-trade.service';

@Module({
  providers: [AutoTradeService],
  exports: [AutoTradeService],
})
export class AutoTradeModule {}
```

- [ ] **Step 2: Rewrite `trade-executor.service.ts`** (only `TradeResult` — imported by the PnL service — and `getTradeHistory` survive)

```ts
// src/app/trade-executor/trade-executor.service.ts
import { Injectable } from '@nestjs/common';
import type { ExchangeType, OrderSide, Fill } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';

export interface TradeResult {
  orderId: string;
  exchange: ExchangeType;
  side: OrderSide;
  status: 'filled' | 'failed' | 'partial';
  filledSize: number;
  avgFillPrice: number;
  fee: number;
  netCost: number;
  timestamp: string;
  reason?: string;
}

/** Read-only view of executed trades. Orders are only ever placed via ExecutionService.placeOrder. */
@Injectable()
export class TradeExecutorService {
  constructor(private readonly execution: ExecutionService) {}

  getTradeHistory(): Promise<TradeResult[]> {
    const fills = this.execution.getAllFills();
    return Promise.resolve(
      fills.map((f: Fill) => ({
        orderId: f.orderId,
        exchange: f.exchange,
        side: f.side,
        status: 'filled' as const,
        filledSize: f.size,
        avgFillPrice: f.price,
        fee: f.fee,
        netCost: f.price * f.size + f.fee,
        timestamp: f.timestamp,
      })),
    );
  }
}
```

```ts
// src/app/trade-executor/trade-executor.module.ts
import { Module } from '@nestjs/common';
import { TradeExecutorService } from './trade-executor.service';
import { ExecutionModule } from '../execution/execution.module';

@Module({
  imports: [ExecutionModule],
  providers: [TradeExecutorService],
  exports: [TradeExecutorService],
})
export class TradeExecutorModule {}
```

- [ ] **Step 3: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output; `npx jest -c jest.backend.config.js` → all suites pass.

---

### Task 15: Honest session stats (one pure function, both producers)

**Files:**
- Create: `src/app/reporting/session-stats.ts`
- Test: `src/app/reporting/session-stats.spec.ts`
- Modify: `shared-types/src/lib/trading-types.ts` (`SessionStats`), `src/app/trades/trades.controller.ts` (`getStats`), `src/app/reporting/reporting.service.ts`, `src/app/reporting/reporting.controller.ts`

- [ ] **Step 1: Write the failing test**

```ts
// src/app/reporting/session-stats.spec.ts
import { buildSessionStats } from './session-stats';

const counts = { placed: 5, filled: 3, cancelled: 1, failed: 2, firstAt: '2026-10-01T10:00:00.000Z' };
const dayStart = new Date('2026-10-03T00:00:00Z');

describe('buildSessionStats', () => {
  it('uses the ledger counts and only real fields', () => {
    const stats = buildSessionStats(counts, [], dayStart);
    expect(stats).toEqual({
      startedAt: '2026-10-01T10:00:00.000Z',
      ordersPlaced: 5, ordersFilled: 3, ordersCancelled: 1, ordersFailed: 2,
      pnl: 0, dailyPnl: 0,
    });
    expect(stats).not.toHaveProperty('startingBalance');
    expect(stats).not.toHaveProperty('openPositions');
  });

  it('sums total P&L, and daily P&L only from the current window', () => {
    const history = [
      { netPnl: 10, timestamp: '2026-10-02T23:59:59.000Z' },
      { netPnl: 5, timestamp: '2026-10-03T00:00:00.000Z' },
      { netPnl: -2, timestamp: '2026-10-03T12:00:00.000Z' },
    ];
    const stats = buildSessionStats(counts, history, dayStart);
    expect(stats.pnl).toBe(13);
    expect(stats.dailyPnl).toBe(3);
  });

  it('has no start time and zero counts when nothing has happened', () => {
    const empty = { placed: 0, filled: 0, cancelled: 0, failed: 0, firstAt: null };
    expect(buildSessionStats(empty, [], dayStart)).toEqual({
      startedAt: null, ordersPlaced: 0, ordersFilled: 0, ordersCancelled: 0, ordersFailed: 0, pnl: 0, dailyPnl: 0,
    });
  });
});
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js src/app/reporting/session-stats.spec.ts` → FAIL, module not found.

- [ ] **Step 3: Implement**

```ts
// src/app/reporting/session-stats.ts
import type { SessionStats } from '@arb-monitor/shared-types';

export interface OrderCounts {
  placed: number;
  filled: number;
  cancelled: number;
  failed: number;
  firstAt: string | null;
}

/** Session stats from real data only: ledger counts + realised P&L history. Nothing is invented. */
export function buildSessionStats(
  counts: OrderCounts,
  history: Array<{ netPnl: number; timestamp: string }>,
  dayStart: Date,
): SessionStats {
  const since = dayStart.getTime();
  const pnl = history.reduce((sum, e) => sum + e.netPnl, 0);
  const dailyPnl = history
    .filter((e) => new Date(e.timestamp).getTime() >= since)
    .reduce((sum, e) => sum + e.netPnl, 0);
  return {
    startedAt: counts.firstAt,
    ordersPlaced: counts.placed,
    ordersFilled: counts.filled,
    ordersCancelled: counts.cancelled,
    ordersFailed: counts.failed,
    pnl,
    dailyPnl,
  };
}
```

- [ ] **Step 4: Shared type** — replace `interface SessionStats` in `shared-types/src/lib/trading-types.ts` with:

```ts
export interface SessionStats {
  /** When the first order was recorded, or null if none yet. */
  startedAt: string | null;
  /** Orders that reached the exchange (failed rejections excluded). */
  ordersPlaced: number;
  /** Orders recorded as filled. */
  ordersFilled: number;
  /** Orders recorded as cancelled. */
  ordersCancelled: number;
  /** Orders Binance definitively rejected. */
  ordersFailed: number;
  /** Realised P&L across recorded trades. */
  pnl: number;
  /** Realised P&L since the start of the current day window (see dailyWindowStart). */
  dailyPnl: number;
}
```
Rebuild shared-types (command in Task 2 Step 3).

- [ ] **Step 5: Use it in `TradesController.getStats`** — add imports `DatabaseService`, `buildSessionStats`, `dailyWindowStart` and inject `private readonly db: DatabaseService` as a third constructor parameter; replace `getStats` with:

```ts
  @Get('stats')
  async getStats(): Promise<SessionStats> {
    const counts = await this.db.orderStatusCounts();
    return buildSessionStats(counts, this.pnl.getHistory(), dailyWindowStart(new Date()));
  }
```
(imports: `import { DatabaseService } from '../database/database.service';`, `import { buildSessionStats } from '../reporting/session-stats';`, `import { dailyWindowStart } from '../execution/daily-window';`)

- [ ] **Step 6: Use it in `ReportingService` / `ReportsController`** — in `reporting.service.ts` add `import { DatabaseService } from '../database/database.service';`, `import { dailyWindowStart } from '../execution/daily-window';`, `import { buildSessionStats } from './session-stats';`, add `private readonly db: DatabaseService,` as the 4th constructor parameter, and replace `getSessionStats()` and `getExportData()` with:

```ts
  async getSessionStats(): Promise<SessionStats> {
    const counts = await this.db.orderStatusCounts();
    return buildSessionStats(counts, this.pnl.getHistory(), dailyWindowStart(new Date()));
  }
```
```ts
  async getExportData() {
    return {
      trades: this.pnl.getHistory(),
      summary: await this.getSessionStats(),
      generatedAt: new Date().toISOString(),
    };
  }
```
In `reporting.controller.ts`: change `getStats(): SessionStats {` to `getStats(): Promise<SessionStats> {` and make `export()` async:
```ts
  @Get('export')
  async export() {
    return {
      format: 'json',
      data: await this.reporting.getExportData(),
      filename: `report-${new Date().toISOString().slice(0, 10)}.json`,
    };
  }
```

- [ ] **Step 7: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output; `npx jest -c jest.backend.config.js src/app/reporting` → pass.

---

### Task 16: Real prices and a real portfolio (delete the invented numbers)

**Files:**
- Create: `src/app/portfolio/price.service.ts`
- Rewrite: `src/app/portfolio/portfolio.service.ts`, `portfolio.controller.ts`, `portfolio.module.ts`
- Test: `src/app/portfolio/price.service.spec.ts`, `src/app/portfolio/portfolio.service.spec.ts`

- [ ] **Step 1: Write the failing tests**

```ts
// src/app/portfolio/price.service.spec.ts
import { PriceService } from './price.service';

const rows = [
  { symbol: 'BTCUSDT', price: '60000.50' },
  { symbol: 'ETHUSDT', price: '3000' },
  { symbol: 'BADUSDT', price: '0' },
  { symbol: 'NANUSDT', price: 'abc' },
  { symbol: 'BTCEUR', price: '55000' },
];
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe('PriceService', () => {
  it('values USDT at 1 and other assets from their USDT market', async () => {
    const snap = await new PriceService(async () => ok(rows)).snapshot();
    expect(snap.usdPrice('USDT')).toBe(1);
    expect(snap.usdPrice('BTC')).toBe(60000.5);
    expect(snap.usdPrice('ETH')).toBe(3000);
  });

  it('returns null — never a guess — for unknown assets and invalid prices', async () => {
    const snap = await new PriceService(async () => ok(rows)).snapshot();
    expect(snap.usdPrice('XYZ')).toBeNull();
    expect(snap.usdPrice('BAD')).toBeNull();
    expect(snap.usdPrice('NAN')).toBeNull();
  });

  it('caches within the TTL and refetches after it', async () => {
    let t = 1000;
    const fetchFn = jest.fn(async () => ok(rows));
    const svc = new PriceService(fetchFn, 5000, () => t);
    await svc.snapshot();
    t = 3000;
    await svc.snapshot();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    t = 7000;
    await svc.snapshot();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('throws on a non-OK response and requests the mainnet ticker endpoint', async () => {
    const fetchFn = jest.fn(async () => ({ ok: false, status: 503, json: async () => [] }));
    await expect(new PriceService(fetchFn as never).snapshot()).rejects.toThrow(/HTTP 503/);
    expect(fetchFn).toHaveBeenCalledWith('https://api.binance.com/api/v3/ticker/price');
  });
});
```

```ts
// src/app/portfolio/portfolio.service.spec.ts
import { PortfolioService } from './portfolio.service';

const balances = [
  { asset: 'BTC', free: 0.5, locked: 0.1 },
  { asset: 'USDT', free: 100, locked: 0 },
  { asset: 'XYZ', free: 1, locked: 0 },
];
const prices = {
  snapshot: async () => ({ usdPrice: (a: string) => (a === 'USDT' ? 1 : a === 'BTC' ? 60000 : null) }),
};

function make(opts: { connected?: boolean; balances?: typeof balances } = {}) {
  const execution = {
    isLiveConfigured: () => opts.connected ?? true,
    getAccountBalance: jest.fn(async () => opts.balances ?? balances),
  };
  return new PortfolioService(execution as never, prices as never);
}

describe('PortfolioService', () => {
  it('values balances with real prices and lists unvalued assets instead of guessing', async () => {
    const summary = await make().getSummary();
    expect(summary.totalValue).toBeCloseTo(0.6 * 60000 + 100, 6);
    expect(summary.byExchange[0].unvaluedAssets).toEqual(['XYZ']);
    expect(summary.byExchange[0].balances.BTC).toEqual({ asset: 'BTC', free: 0.5, locked: 0.1, total: 0.6 });
  });

  it('reports an empty portfolio (not an invented one) when Binance is not connected', async () => {
    const summary = await make({ connected: false }).getSummary();
    expect(summary.totalValue).toBe(0);
    expect(summary.byExchange).toEqual([]);
  });

  it('tracks the peak from observed values only — no hard-coded starting balance', async () => {
    const svc = make();
    const first = await svc.getSummary();
    expect(first.peakValue).toBe(first.totalValue);
    expect(first.drawdownFromPeak).toBe(0);
  });

  it('survives a price-feed outage by leaving non-USDT assets unvalued', async () => {
    const execution = { isLiveConfigured: () => true, getAccountBalance: async () => balances };
    const broken = { snapshot: async () => { throw new Error('down'); } };
    const summary = await new PortfolioService(execution as never, broken as never).getSummary();
    expect(summary.totalValue).toBe(100);
    expect(summary.byExchange[0].unvaluedAssets).toEqual(['BTC', 'XYZ']);
  });
});
```

- [ ] **Step 2: Run to see them fail** — `npx jest -c jest.backend.config.js src/app/portfolio` → FAIL.

- [ ] **Step 3: Implement**

```ts
// src/app/portfolio/price.service.ts
import { BINANCE_BASE_URL } from '../execution/binance-constants';

export interface PriceSnapshot {
  /** USD value of one unit, or null when no USDT market exists. Never a guess. */
  usdPrice(asset: string): number | null;
}

type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Binance public ticker prices (all symbols), cached briefly. */
export class PriceService {
  private cache: { at: number; map: Map<string, number> } | null = null;

  constructor(
    private readonly fetchFn: FetchFn = (url) => fetch(url),
    private readonly ttlMs = 5000,
    private readonly now: () => number = Date.now,
  ) {}

  async snapshot(): Promise<PriceSnapshot> {
    const map = await this.load();
    return {
      usdPrice: (asset) => (asset === 'USDT' ? 1 : (map.get(`${asset}USDT`) ?? null)),
    };
  }

  private async load(): Promise<Map<string, number>> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) return this.cache.map;
    const res = await this.fetchFn(`${BINANCE_BASE_URL}/api/v3/ticker/price`);
    if (!res.ok) throw new Error(`Binance price feed HTTP ${res.status}`);
    const rows = (await res.json()) as Array<{ symbol: string; price: string }>;
    const map = new Map<string, number>();
    for (const r of rows) {
      const price = Number(r.price);
      if (Number.isFinite(price) && price > 0) map.set(r.symbol, price);
    }
    this.cache = { at: this.now(), map };
    return map;
  }
}
```

```ts
// src/app/portfolio/portfolio.service.ts
import { Injectable } from '@nestjs/common';
import type { Balance, ExchangeBalance, PortfolioSummary, Position } from '@arb-monitor/shared-types';
import { ExecutionService } from '../execution/execution.service';
import { PriceService, PriceSnapshot } from './price.service';

/** Portfolio computed from the live Binance account and real prices. No constants, no guesses. */
@Injectable()
export class PortfolioService {
  private readonly positions = new Map<string, Position>();
  private latest: ExchangeBalance | null = null;
  private sessionStartValue: number | null = null;
  private peakValue = 0;

  constructor(
    private readonly execution: ExecutionService,
    private readonly prices: PriceService,
  ) {}

  /** Re-reads balances from Binance and values them. Leaves the portfolio empty when not connected. */
  async refresh(): Promise<void> {
    if (!this.execution.isLiveConfigured()) {
      this.latest = null;
      return;
    }
    const raw = await this.execution.getAccountBalance();
    let snapshot: PriceSnapshot;
    try {
      snapshot = await this.prices.snapshot();
    } catch {
      snapshot = { usdPrice: (asset) => (asset === 'USDT' ? 1 : null) };
    }

    const balances: Record<string, Balance> = {};
    const unvaluedAssets: string[] = [];
    let total = 0;
    for (const b of raw) {
      const amount = b.free + b.locked;
      balances[b.asset] = { asset: b.asset, free: b.free, locked: b.locked, total: amount };
      const usd = snapshot.usdPrice(b.asset);
      if (usd === null) unvaluedAssets.push(b.asset);
      else total += amount * usd;
    }
    this.latest = {
      exchange: 'binance',
      balances,
      estimatedValue: total,
      updatedAt: new Date().toISOString(),
      unvaluedAssets,
    };
    if (this.sessionStartValue === null) this.sessionStartValue = total;
    this.peakValue = Math.max(this.peakValue, total);
  }

  getBalances(): ExchangeBalance[] {
    return this.latest ? [this.latest] : [];
  }

  getPositions(exchange?: string): Position[] {
    const list = Array.from(this.positions.values());
    return exchange ? list.filter((p) => p.exchange === exchange) : list;
  }

  async getSummary(): Promise<PortfolioSummary> {
    await this.refresh();
    const balances = this.getBalances();
    const totalValue = balances.reduce((s, b) => s + b.estimatedValue, 0);
    const positions = this.getPositions();
    const totalUnrealized = positions.reduce((s, p) => s + p.unrealizedPnl, 0);
    const totalRealized = positions.reduce((s, p) => s + p.realizedPnl, 0);
    return {
      totalValue,
      totalUnrealizedPnl: totalUnrealized,
      totalRealizedPnl: totalRealized,
      totalPnl: totalUnrealized + totalRealized,
      byExchange: balances,
      peakValue: this.peakValue,
      drawdownFromPeak: totalValue - this.peakValue,
      updatedAt: new Date().toISOString(),
    };
  }
}
```

```ts
// src/app/portfolio/portfolio.controller.ts
import { Controller, Get } from '@nestjs/common';
import type { PortfolioSummary, Balance, Position } from '@arb-monitor/shared-types';
import { PortfolioService } from './portfolio.service';

@Controller('portfolio')
export class PortfolioController {
  constructor(private readonly portfolio: PortfolioService) {}

  @Get('summary')
  getSummary(): Promise<PortfolioSummary> {
    return this.portfolio.getSummary();
  }

  @Get('positions')
  getPositions(): Position[] {
    return this.portfolio.getPositions();
  }

  @Get('balances')
  async getBalances(): Promise<Balance[]> {
    await this.portfolio.refresh();
    return this.portfolio.getBalances().flatMap((eb) =>
      Object.entries(eb.balances).map(([asset, bal]) => ({ ...bal, asset })),
    );
  }
}
```

```ts
// src/app/portfolio/portfolio.module.ts
import { Module } from '@nestjs/common';
import { ExecutionModule } from '../execution/execution.module';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';
import { PriceService } from './price.service';

@Module({
  imports: [ExecutionModule],
  controllers: [PortfolioController],
  providers: [PortfolioService, { provide: PriceService, useFactory: () => new PriceService() }],
  exports: [PortfolioService],
})
export class PortfolioModule {}
```

- [ ] **Step 4: Run to see them pass** — `npx jest -c jest.backend.config.js src/app/portfolio` → all pass.

- [ ] **Step 5: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 17: Keep the current UI order form valid, document the environment

**Files:**
- Modify: `arb-monitor-ui/src/components/OrderPanel.tsx` (the `body` literal, ~L148-153), `.env.example`

- [ ] **Step 1: Patch the order body** — in `OrderPanel.tsx` replace

```ts
    const body: Record<string, unknown> = {
      exchange,
      side,
      type,
      size: qty,
    };
```
with

```ts
    // Binance is the only execution venue; the backend requires an explicit symbol and rejects any other exchange.
    const body: Record<string, unknown> = {
      exchange: 'binance',
      symbol: 'BTCUSDT',
      side,
      type,
      size: qty,
    };
```
(The full order flow is rebuilt in Plan 2; this keeps the form working until then.)

- [ ] **Step 2: Replace `.env.example`** with:

```bash
# Server
PORT=3000
# Bind address. Leave unset for local development; set 127.0.0.1 on a server that has no firewall.
HOST=
SSE_PORT=3001
NODE_ENV=development

# Database (orders, fills, audit log, encrypted exchange keys). Without it, trading is disabled.
DATABASE_URL=postgres://arb_monitor:CHANGE_ME@localhost:5432/arb_monitor

# 32 random bytes, base64. Encrypts the client's exchange API keys at rest. Server-only: never commit,
# never put it in the database. Generate with:
#   node -e "console.log(require('crypto').randomBytes(32).toString('base64'))"
# Losing it means the stored keys cannot be decrypted and must be entered again.
ARB_MASTER_KEY=

# Tracked pair for the live feed (also the default symbol for account queries).
BINANCE_SYMBOL=BTCUSDT
```
(Binance API keys are NOT environment variables any more — they are connected in Settings and stored encrypted in the database. There is no testnet or base-URL setting.)

- [ ] **Step 3: Checkpoint** — `npx tsc -p tsconfig.build.json --noEmit` → no output.

---

### Task 18: Final verification and boot smoke test

- [ ] **Step 1: Full backend suite** — `npx jest -c jest.backend.config.js 2>&1 | grep -E "^(PASS|FAIL|Tests:|Test Suites:)"` → every suite `PASS`, no `FAIL`.
- [ ] **Step 2: Type check** — `npx tsc -p tsconfig.build.json --noEmit` → no output.
- [ ] **Step 3: Lint the files this plan touched** — `npx eslint src/app/settings src/app/execution src/app/portfolio src/app/reporting/session-stats.ts` → no *errors* in new files (pre-existing warnings elsewhere are out of scope).
- [ ] **Step 4: Search for leftover invented values** — `grep -rnE "100_?000|guessPrice|105_?000|testnet|BINANCE_BASE_URL|BINANCE_API_(KEY|SECRET)" src --include=*.ts | grep -v "\.spec\.ts"` → Expected: only comments that explain removal, no logic. Fix anything else.
- [ ] **Step 5: Boot smoke test (no keys, no database, no orders can leave the machine)**

Run (Git Bash, from `arb-monitor/`; builds to the git-ignored `dist-temp/`):
```bash
npx tsc -p tsconfig.build.json
MK=$(node -e "console.log(require('crypto').randomBytes(32).toString('base64'))")
PORT=3999 HOST=127.0.0.1 SSE_PORT=3998 ARB_MASTER_KEY="$MK" DATABASE_URL=postgres://x:x@127.0.0.1:1/none node dist-temp/src/main.js > /c/tmp/arb-smoke.log 2>&1 &
sleep 12
B=http://127.0.0.1:3999/api
echo "status:        $(curl -s $B/settings/exchange)"
echo "limits (503):  $(curl -s -o /dev/null -w '%{http_code}' $B/settings/limits)"
echo "baseUrl (400): $(curl -s -X PUT -H 'content-type: application/json' -d '{"apiKey":"a","apiSecret":"b","baseUrl":"https://testnet.binance.vision"}' $B/settings/exchange)"
echo "connect (503): $(curl -s -X PUT -H 'content-type: application/json' -d "{\"apiKey\":\"$(printf 'A%.0s' {1..64})\",\"apiSecret\":\"$(printf 'B%.0s' {1..64})\"}" $B/settings/exchange)"
echo "okx (400):     $(curl -s -X POST -H 'content-type: application/json' -d '{"exchange":"okx","symbol":"BTCUSDT","side":"buy","type":"market","size":0.001}' $B/execution/place)"
echo "no keys (409): $(curl -s -X POST -H 'content-type: application/json' -d '{"exchange":"binance","symbol":"BTCUSDT","side":"buy","type":"market","size":0.001}' $B/execution/place)"
echo "old config route gone (404): $(curl -s -o /dev/null -w '%{http_code}' -X POST -H 'content-type: application/json' -d '{}' $B/execution/config)"
kill %1 2>/dev/null
```
Expected: status JSON has `"connected":false` and `"ready":{"database":false,"masterKey":true}`; limits `503`; baseUrl → `base_url_not_allowed`; connect → `database_unavailable`; okx → `exchange_not_supported`; no-keys → `exchange_not_connected`; old config route `404`. `grep -ci "error" /c/tmp/arb-smoke.log` should show no Nest dependency-injection errors (an unresolved-dependency error here means a module wiring mistake — fix before proceeding). Then delete `/c/tmp/arb-smoke.log`.

- [ ] **Step 6: Update CLAUDE.md** (`arbitary/CLAUDE.md`): replace the Execution bullet's credential description (keys now come from Settings → encrypted in `arb_credentials`; `ARB_MASTER_KEY` required; no `BINANCE_*`/testnet env), add the new endpoints (`/settings/exchange`, `/settings/limits`, `/settings/audit`), the guardrail choke point, `jest.backend.config.js` as the test command (replacing the inline JSON config and the stale-spec note), and the new env vars.

- [ ] **Step 7: bd** — `bd update arbitary-k75 --notes="Plan 1 (backend) implemented: <summary>. Remaining: Plan 2 (UI), Plan 3 (rollout)."`; update/close `arbitary-08t` (fake price oracle removed) and `arbitary-3ot` (stats now from ledger).

- [ ] **Step 8: Report to the owner** with the test counts, the smoke-test output, the six deviations listed at the top, and ask whether to commit (do not commit unasked).

---

## Self-review (spec coverage)

| Spec section | Task |
|---|---|
| 4.1 constant mainnet URL; no `BINANCE_BASE_URL`/`baseUrl` | 3, 9, 12 (controller rejects `baseUrl`), 13 (module) |
| 4.1 explicit `symbol`; `exchange` must be `binance`; no `normaliseSymbol` | 7, 9, 13 |
| 4.1 placed/filled only from Binance; 409 when not connected; fail closed | 9, 13 |
| 4.1 delete price table, real prices, `valueUsd: null` equivalent (`unvaluedAssets`) | 2, 16 |
| 4.1 stats from the ledger, nothing invented | 15 (+ ReportingService, the second producer the spec missed) |
| 4.2 tables, AES-256-GCM vault, master key rules | 4, 8, 10 |
| 4.2 `GET/PUT/DELETE /settings/exchange`, validate-before-save, hot-swap, breaker reset | 11, 12, 9 (`configure` resets the breaker; tested) |
| 4.2 reject withdrawal-enabled keys; warn if not IP-restricted | 11, 12 |
| 4.2 `/settings/limits`, `/settings/audit`; remove `POST /execution/config` | 10, 12, 13 |
| 4.3 single choke point, allowlist, per-order + daily caps, fail closed without reference price | 6, 13 |
| 4.3 audit of every attempt with client IP | 7, 10, 13 (IP forwarding from the UI proxy is a Plan 2 item) |
| 4.3 `dailyWindowStart` owner policy in one function | 5 |
| 6 tests, `jest.backend.config.js`, stale PnL spec | 1 and every task |
| Added during planning | ambiguous failures counted (13), market avg price (9), dead dual-leg code (14), second stats producer (15) |

**Not in this plan (by design):** UI redesign, Settings screen, emoji guard, forwarding `x-real-ip` through the Next proxy routes (Plan 2); `ARB_MASTER_KEY` generation on the server, `.env` cleanup, SQL dry-run in a rolled-back transaction, deploy (Plan 3).

**Known limitations (documented, not hidden):** `filled` counts reflect the status at the placement response (open limit orders are not re-synced); `getOpenOrders/cancel/getRecentTrades` still query the default symbol only; market-order notional uses the live best bid/ask of the tracked pair only (other symbols require a limit price).

**Type consistency check:** `OrderLimits`, `GuardInput/GuardContext/GuardResult`, `KeyPermissions`, `StoredCredential`, `ExchangeStatus`, `PlaceOrderParams/RequestContext`, `OrderCounts` are each defined once and imported by name everywhere; `ExecutionStrategy.isConfigured`, `BinanceExecutionStrategy.disconnect()`, `DatabaseService.queryStrict/dailyNotionalSince/orderStatusCounts` are defined (Tasks 9, 8) before first use (Tasks 12, 13, 15).
