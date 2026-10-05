# Venue Foundation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the order path exchange-aware (routing by exchange id, per-exchange enablement, per-exchange credential encryption and storage, per-exchange reference prices) with **zero change in behaviour for Binance**, so OKX, KuCoin and MEXC adapters can be added one at a time in later plans.

**Architecture:** An `ExchangeVenue` interface (what `ExecutionService` needs from an exchange) and a `VenueRegistry` (id to venue, plus the `ENABLED_VENUES` switch, default `binance`). `BinanceExecutionStrategy` becomes the first venue by gaining `id`, `label` and `classifyError`. `ExecutionService` takes the registry instead of one strategy. The guardrail's reference price is read per exchange (Binance: unchanged market stream; others: the recorded live feed in `MicrostructureService`). The credential vault binds ciphertext to its exchange, and `arb_credentials` gains an optional passphrase column.

**Tech Stack:** NestJS 11 (non-strict TypeScript), jest via `jest.backend.config.js`, Postgres through `DatabaseService`.

Spec: `docs/superpowers/specs/2026-10-06-multi-exchange-orders-design.md`. This is plan 1 of the rollout; it adds **no** new exchange and enables nothing new. No test sends a real order. Nothing here is deployed.

**Deviation from the spec, on purpose:** the spec says the exchange id is required in an order request. Existing callers and tests omit it, so it stays optional and defaults to `binance`; the new Trade page will always send it. Revisit when the UI plan lands.

Run every command from `arb-monitor/`. Commit with the trailer `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`; do not push or deploy.

---

## File structure

| File | Action | Responsibility |
|---|---|---|
| `src/app/execution/venues/venue.ts` | create | `ExchangeVenue`, `OutcomeClass`, `classifyHttpError` |
| `src/app/execution/venues/enabled-venues.ts` | create | `ALL_VENUES`, `parseEnabledVenues` |
| `src/app/execution/venues/venue-registry.ts` | create | `VenueRegistry` |
| `src/app/execution/venues/venues.spec.ts` | create | Tests for the three files above |
| `src/app/execution/venues/binance-venue.spec.ts` | create | Binance identifies itself and classifies errors |
| `src/app/execution/order-request.ts` + `.spec.ts` | modify | Four exchange ids, `symbol_unsupported` for OKX/KuCoin |
| `src/app/settings/credential-vault.ts` + `.spec.ts` | modify | Exchange-bound ciphertext (Binance bytes unchanged) |
| `src/app/database/database.service.ts` | modify | `api_passphrase_enc` column |
| `src/app/settings/credentials.repository.ts` + `.spec.ts` | modify | Read and write the passphrase |
| `src/app/execution/binance-execution.strategy.ts` | modify | `id`, `label`, `classifyError` |
| `src/app/execution/execution.service.ts` + `.spec.ts` | modify | Route by exchange |
| `src/app/microstructure/microstructure.service.ts` + `.spec.ts` | modify | `referenceQuote` |
| `src/app/execution/guardrail.ts`, `guardrail.service.ts` + `.spec.ts` | modify | Reference price per exchange |
| `src/app/execution/execution.module.ts` | modify | Registry provider, microstructure import |
| `src/app/execution/execution.strategy.ts` | delete | Dead abstract token |

---

### Task 1: Venue contract, enabled venues, registry

**Files:**
- Create: `src/app/execution/venues/venue.ts`, `enabled-venues.ts`, `venue-registry.ts`
- Test: `src/app/execution/venues/venues.spec.ts`

- [ ] **Step 1: Write the failing test**

Create `src/app/execution/venues/venues.spec.ts`:

```ts
import { parseEnabledVenues } from './enabled-venues';
import { classifyHttpError } from './venue';
import { VenueRegistry } from './venue-registry';

describe('parseEnabledVenues', () => {
  it('defaults to binance only', () => {
    expect(parseEnabledVenues(undefined)).toEqual(['binance']);
    expect(parseEnabledVenues('')).toEqual(['binance']);
    expect(parseEnabledVenues('   ')).toEqual(['binance']);
  });

  it('reads a comma list, ignoring case and spaces, in a fixed order without duplicates', () => {
    expect(parseEnabledVenues('binance,okx')).toEqual(['binance', 'okx']);
    expect(parseEnabledVenues(' OKX , mexc ')).toEqual(['okx', 'mexc']);
    expect(parseEnabledVenues('mexc,okx,okx')).toEqual(['okx', 'mexc']);
  });

  it('ignores unknown names and falls back to binance when nothing valid is left', () => {
    expect(parseEnabledVenues('okx,coinbase')).toEqual(['okx']);
    expect(parseEnabledVenues('coinbase')).toEqual(['binance']);
  });
});

describe('classifyHttpError', () => {
  it('treats an HTTP 4xx from the exchange as a definitive refusal', () => {
    expect(classifyHttpError('Binance POST /api/v3/order -> HTTP 400: {"code":-1013}')).toBe('definitive');
    expect(classifyHttpError('MEXC POST /api/v3/order -> HTTP 429: busy')).toBe('definitive');
  });

  it('treats everything else as unconfirmed: the order may exist', () => {
    expect(classifyHttpError('fetch failed')).toBe('unconfirmed');
    expect(classifyHttpError('Binance POST /api/v3/order -> HTTP 502: bad gateway')).toBe('unconfirmed');
    expect(classifyHttpError('The operation was aborted due to timeout')).toBe('unconfirmed');
  });
});

describe('VenueRegistry', () => {
  const venue = (id: 'binance' | 'okx') => ({ id, label: id, isConfigured: true }) as never;

  it('finds a registered venue and reports which are enabled', () => {
    const r = new VenueRegistry([venue('binance'), venue('okx')], ['binance']);
    expect(r.get('okx')).toBeDefined();
    expect(r.isEnabled('binance')).toBe(true);
    expect(r.isEnabled('okx')).toBe(false);
    expect(r.enabledIds()).toEqual(['binance']);
  });

  it('returns undefined for an exchange with no adapter, even when enabled', () => {
    const r = new VenueRegistry([venue('binance')], ['binance', 'okx']);
    expect(r.isEnabled('okx')).toBe(true);
    expect(r.get('okx')).toBeUndefined();
  });
});
```

- [ ] **Step 2: Run it and see it fail**

Run: `npx jest -c jest.backend.config.js src/app/execution/venues/venues.spec.ts`
Expected: FAIL, "Cannot find module './enabled-venues'".

- [ ] **Step 3: Implement**

Create `src/app/execution/venues/venue.ts`:

```ts
import type { ExchangeType, ExecutionResult, Order } from '@arb-monitor/shared-types';

/** Whether a failed order may still exist at the exchange. */
export type OutcomeClass = 'definitive' | 'unconfirmed';

/**
 * What ExecutionService needs from an exchange. One implementation per venue; Binance's is
 * BinanceExecutionStrategy. Credentials are loaded into the venue by CredentialsService.
 */
export interface ExchangeVenue {
  readonly id: ExchangeType;
  /** Display name used in messages, for example "Binance". */
  readonly label: string;
  readonly isConfigured: boolean;
  execute(order: Order): Promise<ExecutionResult>;
  cancel(orderId: string): Promise<Order | null>;
  getOrder(orderId: string): Promise<Order | null>;
  getOpenOrders(exchange?: ExchangeType): Promise<Order[]>;
  /** Decides whether a thrown error means the order was definitely refused or may still exist. */
  classifyError(err: unknown): OutcomeClass;
}

/**
 * An HTTP 4xx from the exchange is a definitive refusal (the order was not accepted). Anything else
 * (timeout, 5xx, dropped connection) is unconfirmed: the order may exist, so it still counts toward
 * the daily limit and the user is told to check the exchange before retrying.
 */
export function classifyHttpError(message: string): OutcomeClass {
  return /HTTP 4\d\d/.test(message) ? 'definitive' : 'unconfirmed';
}
```

Create `src/app/execution/venues/enabled-venues.ts`:

```ts
import type { ExchangeType } from '@arb-monitor/shared-types';

export const ALL_VENUES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc'];

/**
 * The exchanges allowed to place orders, from ENABLED_VENUES (comma list). Defaults to Binance only, so
 * deploying code for a new exchange enables nothing until the owner adds it here on purpose.
 */
export function parseEnabledVenues(raw: string | undefined): ExchangeType[] {
  const wanted = (raw ?? '')
    .split(',')
    .map((s) => s.trim().toLowerCase())
    .filter(Boolean);
  const known = ALL_VENUES.filter((v) => wanted.includes(v));
  return known.length > 0 ? [...known] : ['binance'];
}
```

Create `src/app/execution/venues/venue-registry.ts`:

```ts
import type { ExchangeType } from '@arb-monitor/shared-types';
import type { ExchangeVenue } from './venue';

/** Maps an exchange id to its adapter and says which exchanges may place orders at all. */
export class VenueRegistry {
  private readonly byId = new Map<ExchangeType, ExchangeVenue>();

  constructor(
    venues: ExchangeVenue[],
    private readonly enabled: readonly ExchangeType[],
  ) {
    for (const v of venues) this.byId.set(v.id, v);
  }

  isEnabled(id: ExchangeType): boolean {
    return this.enabled.includes(id);
  }

  get(id: ExchangeType): ExchangeVenue | undefined {
    return this.byId.get(id);
  }

  enabledIds(): ExchangeType[] {
    return [...this.enabled];
  }
}
```

- [ ] **Step 4: Run it and see it pass**

Run: `npx jest -c jest.backend.config.js src/app/execution/venues/venues.spec.ts`
Expected: PASS, 7 tests.

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/execution/venues
git commit -m "feat(backend): exchange venue contract, ENABLED_VENUES and registry" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```
(Run `git` from the repository root `arbitary/`, where the `arb-monitor/` paths are valid.)

---

### Task 2: Order request accepts the four exchanges

**Files:**
- Modify: `src/app/execution/order-request.ts`
- Modify: `src/app/execution/order-request.spec.ts`

- [ ] **Step 1: Update the tests first**

In `src/app/execution/order-request.spec.ts`, replace the first two tests and the `rejects exchange` test as follows. The two parse tests now expect `exchange: 'binance'` in the result:

```ts
  it('parses a valid market order', () => {
    expect(parseOrderRequest(ok as never)).toEqual({ exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 });
  });

  it('parses a valid limit order and keeps its price', () => {
    expect(parseOrderRequest({ ...ok, type: 'limit', price: 60000 } as never)).toEqual({
      exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.002, price: 60000,
    });
  });
```

and replace

```ts
  it.each(['okx', 'kucoin', 'mexc', 'binance→okx'])('rejects exchange %s', (exchange) => {
    expect(codeOf({ ...ok, exchange })).toBe('exchange_not_supported');
  });
```

with

```ts
  it('defaults a missing exchange to binance', () => {
    expect(parseOrderRequest({ symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 1 } as never).exchange).toBe('binance');
    expect(parseOrderRequest({ ...ok, exchange: null } as never).exchange).toBe('binance');
  });

  it.each(['binance', 'okx', 'kucoin', 'mexc'])('accepts exchange %s', (exchange) => {
    expect(parseOrderRequest({ ...ok, exchange } as never).exchange).toBe(exchange);
  });

  it.each(['coinbase', 'binance-okx', 'OKX', '', 7])('rejects the unknown exchange %p', (exchange) => {
    expect(codeOf({ ...ok, exchange })).toBe('exchange_not_supported');
  });

  it.each(['okx', 'kucoin'])('needs a USDT-quoted symbol on %s', (exchange) => {
    expect(codeOf({ ...ok, exchange, symbol: 'BTCUSDT' })).toBe('none');
    expect(codeOf({ ...ok, exchange, symbol: 'BTCUSDC' })).toBe('symbol_unsupported');
    expect(codeOf({ ...ok, exchange, symbol: 'USDT' })).toBe('symbol_invalid');
  });

  it('allows any valid symbol on binance and mexc (the allowlist in Settings still applies)', () => {
    expect(codeOf({ ...ok, exchange: 'binance', symbol: 'BTCUSDC' })).toBe('none');
    expect(codeOf({ ...ok, exchange: 'mexc', symbol: 'BTCUSDC' })).toBe('none');
  });
```

- [ ] **Step 2: Run and see it fail**

Run: `npx jest -c jest.backend.config.js src/app/execution/order-request.spec.ts`
Expected: FAIL (the parse tests lack `exchange`, `okx` is still rejected).

- [ ] **Step 3: Implement**

Replace the contents of `src/app/execution/order-request.ts` with:

```ts
import type { ExchangeType, OrderSide, OrderType } from '@arb-monitor/shared-types';

export type OrderRequestErrorCode =
  | 'exchange_not_supported'
  | 'symbol_required'
  | 'symbol_invalid'
  | 'symbol_unsupported'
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
  exchange: ExchangeType;
  symbol: string;
  side: OrderSide;
  type: OrderType;
  size: number;
  price?: number;
}

const EXCHANGES: readonly ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc'];
const SYMBOL_RE = /^[A-Z0-9]{5,20}$/;
/** OKX and KuCoin write BTC-USDT; we map BTCUSDT to it, which only works for USDT-quoted symbols. */
const USDT_QUOTED_RE = /^[A-Z0-9]{2,15}USDT$/;
const NEEDS_USDT: Partial<Record<ExchangeType, string>> = { okx: 'OKX', kucoin: 'KuCoin' };

/**
 * Validates an untrusted order request. `exchange`, if present, must be one of the four venues
 * (absent means binance); the symbol is explicit and exact (no normalising).
 */
export function parseOrderRequest(input: {
  exchange?: unknown;
  symbol?: unknown;
  side?: unknown;
  type?: unknown;
  size?: unknown;
  price?: unknown;
}): ParsedOrderRequest {
  let exchange: ExchangeType = 'binance';
  if (input.exchange !== undefined && input.exchange !== null) {
    if (typeof input.exchange !== 'string' || !EXCHANGES.includes(input.exchange as ExchangeType)) {
      throw new OrderRequestError(
        'exchange_not_supported',
        'Unknown exchange. Orders can be placed on binance, okx, kucoin or mexc.',
      );
    }
    exchange = input.exchange as ExchangeType;
  }
  if (typeof input.symbol !== 'string' || input.symbol.length === 0) {
    throw new OrderRequestError('symbol_required', 'A symbol such as BTCUSDT is required.');
  }
  if (!SYMBOL_RE.test(input.symbol)) {
    throw new OrderRequestError('symbol_invalid', `"${input.symbol}" is not a valid symbol (example: BTCUSDT).`);
  }
  const needsUsdt = NEEDS_USDT[exchange];
  if (needsUsdt && !USDT_QUOTED_RE.test(input.symbol)) {
    throw new OrderRequestError(
      'symbol_unsupported',
      `${needsUsdt} orders support symbols quoted in USDT, for example BTCUSDT.`,
    );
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
    return { exchange, symbol: input.symbol, side: input.side, type, size: input.size, price: input.price };
  }
  return { exchange, symbol: input.symbol, side: input.side, type, size: input.size };
}
```

Note: `'USDT'` is 4 characters, so it fails `SYMBOL_RE` first and reports `symbol_invalid`, which is what the test expects.

- [ ] **Step 4: Run and see it pass**

Run: `npx jest -c jest.backend.config.js src/app/execution/order-request.spec.ts`
Expected: PASS. (`execution.service.spec.ts` will fail until Task 6; that is expected and fixed there.)

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/execution/order-request.ts arb-monitor/src/app/execution/order-request.spec.ts
git commit -m "feat(backend): order requests may name any of the four exchanges" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 3: Vault ciphertext bound to its exchange

**Files:**
- Modify: `src/app/settings/credential-vault.ts`
- Modify: `src/app/settings/credential-vault.spec.ts`

- [ ] **Step 1: Add the failing tests**

Append inside the existing `describe('CredentialVault', ...)` block of `credential-vault.spec.ts` (before its closing `});`), and add `createCipheriv` to the imports at the top: `import { createCipheriv, randomBytes } from 'node:crypto';`

```ts
  it('still decrypts values stored before exchanges were bound (the Binance format is unchanged)', () => {
    const keyB64 = newKey();
    const key = Buffer.from(keyB64, 'base64');
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', key, iv);
    cipher.setAAD(Buffer.from('arb-credentials:binance:v1'));
    const body = Buffer.concat([cipher.update('legacy-secret', 'utf8'), cipher.final()]);
    const legacy = Buffer.concat([iv, cipher.getAuthTag(), body]);
    expect(new CredentialVault(keyB64).decrypt(legacy)).toBe('legacy-secret');
  });

  it('binds a value to its exchange: another exchange cannot read it', () => {
    const vault = new CredentialVault(newKey());
    const blob = vault.encrypt('okx-secret', 'okx');
    expect(vault.decrypt(blob, 'okx')).toBe('okx-secret');
    expect(() => vault.decrypt(blob, 'binance')).toThrow(VaultError);
    expect(() => vault.decrypt(blob)).toThrow(VaultError);
  });

  it('defaults to binance when no exchange is given', () => {
    const vault = new CredentialVault(newKey());
    expect(vault.decrypt(vault.encrypt('x', 'binance'))).toBe('x');
    expect(vault.decrypt(vault.encrypt('x'), 'binance')).toBe('x');
  });
```

- [ ] **Step 2: Run and see it fail**

Run: `npx jest -c jest.backend.config.js src/app/settings/credential-vault.spec.ts`
Expected: FAIL (`encrypt` takes one argument, so the okx round-trip cannot work).

- [ ] **Step 3: Implement**

In `src/app/settings/credential-vault.ts`: delete the constant line `const AAD = Buffer.from('arb-credentials:binance:v1');` and add, after `const TAG_LEN = 16;`:

```ts
/** Binds a ciphertext to its exchange. For Binance this is byte-for-byte the value used before exchanges existed. */
const aadFor = (exchange: string) => Buffer.from(`arb-credentials:${exchange}:v1`);
```

Change the two methods:

```ts
  encrypt(plain: string, exchange = 'binance'): Buffer {
    const iv = randomBytes(IV_LEN);
    const cipher = createCipheriv('aes-256-gcm', this.key, iv);
    cipher.setAAD(aadFor(exchange));
    const body = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
    return Buffer.concat([iv, cipher.getAuthTag(), body]);
  }

  decrypt(blob: Buffer, exchange = 'binance'): string {
    if (blob.length < IV_LEN + TAG_LEN + 1) {
      throw new VaultError('ciphertext_invalid', 'Stored credential is malformed');
    }
    const iv = blob.subarray(0, IV_LEN);
    const tag = blob.subarray(IV_LEN, IV_LEN + TAG_LEN);
    const body = blob.subarray(IV_LEN + TAG_LEN);
    try {
      const decipher = createDecipheriv('aes-256-gcm', this.key, iv);
      decipher.setAAD(aadFor(exchange));
      decipher.setAuthTag(tag);
      return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
    } catch {
      throw new VaultError(
        'ciphertext_invalid',
        'Stored credential failed authentication (tampered, or encrypted with a different master key)',
      );
    }
  }
```

- [ ] **Step 4: Run and see it pass**

Run: `npx jest -c jest.backend.config.js src/app/settings/credential-vault.spec.ts src/app/settings/credentials.service.spec.ts`
Expected: PASS (existing Binance callers use the default).

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/settings/credential-vault.ts arb-monitor/src/app/settings/credential-vault.spec.ts
git commit -m "feat(backend): bind stored credentials to their exchange" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 4: Optional passphrase column and repository

**Files:**
- Modify: `src/app/database/database.service.ts` (schema, near line 124)
- Modify: `src/app/settings/credentials.repository.ts`
- Modify: `src/app/settings/credentials.repository.spec.ts`

- [ ] **Step 1: Update the tests first**

In `credentials.repository.spec.ts`: add `apiPassphraseEnc: Buffer.from('p'),` to the `stored` object after `apiSecretEnc`, add `api_passphrase_enc: stored.apiPassphraseEnc,` to the mapped row in the second test (after `api_secret_enc`), and replace the last two assertions of the map and upsert tests so they read:

```ts
    expect(got?.apiKeyEnc).toEqual(stored.apiKeyEnc);
    expect(got?.apiPassphraseEnc).toEqual(stored.apiPassphraseEnc);
```

and, in the upsert test, after `expect(params[1]).toEqual(stored.apiKeyEnc);` add:

```ts
    expect(sql).toMatch(/api_passphrase_enc/);
    expect(params[7]).toEqual(stored.apiPassphraseEnc);
```

Add two new tests inside the `describe`:

```ts
  it('maps a row without a passphrase to null (Binance keys have none)', async () => {
    const db = {
      queryStrict: jest.fn().mockResolvedValue({
        rows: [{
          exchange: 'binance', api_key_enc: stored.apiKeyEnc, api_secret_enc: stored.apiSecretEnc, api_passphrase_enc: null,
          key_hint: 'ab12', master_key_id: 'deadbeef', permissions: stored.permissions, verified_at: stored.verifiedAt,
        }],
      }),
    };
    expect((await new CredentialsRepository(db as never).get('binance'))?.apiPassphraseEnc).toBeNull();
  });

  it('stores a missing passphrase as NULL', async () => {
    const db = { queryStrict: jest.fn().mockResolvedValue({ rows: [] }) };
    const { apiPassphraseEnc: _omit, ...withoutPassphrase } = stored;
    await new CredentialsRepository(db as never).put(withoutPassphrase);
    expect(db.queryStrict.mock.calls[0][1][7]).toBeNull();
  });
```

- [ ] **Step 2: Run and see it fail**

Run: `npx jest -c jest.backend.config.js src/app/settings/credentials.repository.spec.ts`
Expected: FAIL (`apiPassphraseEnc` does not exist on the type or the mapped result).

- [ ] **Step 3: Implement**

In `database.service.ts`, immediately after the `CREATE TABLE IF NOT EXISTS arb_credentials (...);` block (the one ending at line 124) add:

```sql

      ALTER TABLE arb_credentials ADD COLUMN IF NOT EXISTS api_passphrase_enc BYTEA;
```

(keep it inside the same template string as its neighbours, with the same indentation).

In `credentials.repository.ts` change the interface, `get` and `put`:

```ts
export interface StoredCredential {
  exchange: string;
  apiKeyEnc: Buffer;
  apiSecretEnc: Buffer;
  /** OKX and KuCoin only; null for exchanges without one. */
  apiPassphraseEnc?: Buffer | null;
  keyHint: string;
  masterKeyId: string;
  permissions: KeyPermissions;
  verifiedAt: Date;
}
```

In `get`: add `api_passphrase_enc` to the `SELECT` list after `api_secret_enc`, and to the returned object `apiPassphraseEnc: row.api_passphrase_enc ?? null,`.

In `put`, replace the statement and parameters with:

```ts
    await this.db.queryStrict(
      `INSERT INTO arb_credentials
         (exchange, api_key_enc, api_secret_enc, key_hint, master_key_id, permissions, verified_at, api_passphrase_enc)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7, $8)
       ON CONFLICT (exchange) DO UPDATE SET
         api_key_enc = EXCLUDED.api_key_enc, api_secret_enc = EXCLUDED.api_secret_enc,
         api_passphrase_enc = EXCLUDED.api_passphrase_enc,
         key_hint = EXCLUDED.key_hint, master_key_id = EXCLUDED.master_key_id,
         permissions = EXCLUDED.permissions, verified_at = EXCLUDED.verified_at, updated_at = now()`,
      [c.exchange, c.apiKeyEnc, c.apiSecretEnc, c.keyHint, c.masterKeyId, JSON.stringify(c.permissions), c.verifiedAt, c.apiPassphraseEnc ?? null],
    );
```

- [ ] **Step 4: Run and see it pass**

Run: `npx jest -c jest.backend.config.js src/app/settings/credentials.repository.spec.ts src/app/database`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/database/database.service.ts arb-monitor/src/app/settings/credentials.repository.ts arb-monitor/src/app/settings/credentials.repository.spec.ts
git commit -m "feat(backend): optional encrypted passphrase on stored credentials" -m "Adds arb_credentials.api_passphrase_enc (idempotent). Needs the usual database rehearsal on the server before it is deployed." -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 5: Binance is the first venue

**Files:**
- Modify: `src/app/execution/binance-execution.strategy.ts`
- Test: `src/app/execution/venues/binance-venue.spec.ts`

- [ ] **Step 1: Write the failing test**

Create `src/app/execution/venues/binance-venue.spec.ts`:

```ts
import { BinanceExecutionStrategy } from '../binance-execution.strategy';

describe('BinanceExecutionStrategy as an ExchangeVenue', () => {
  const venue = new BinanceExecutionStrategy({ broadcastOrder: jest.fn() } as never);

  it('identifies itself', () => {
    expect(venue.id).toBe('binance');
    expect(venue.label).toBe('Binance');
  });

  it('classifies a 4xx refusal as definitive and anything else as unconfirmed', () => {
    expect(venue.classifyError(new Error('Binance POST /api/v3/order -> HTTP 400: {"code":-1013}'))).toBe('definitive');
    expect(venue.classifyError(new Error('fetch failed'))).toBe('unconfirmed');
    expect(venue.classifyError('HTTP 503')).toBe('unconfirmed');
  });
});
```

- [ ] **Step 2: Run and see it fail**

Run: `npx jest -c jest.backend.config.js src/app/execution/venues/binance-venue.spec.ts`
Expected: FAIL ("Property 'id' does not exist").

- [ ] **Step 3: Implement**

In `binance-execution.strategy.ts` add the import `import { classifyHttpError, type ExchangeVenue, type OutcomeClass } from './venues/venue';`, change the class line to `export class BinanceExecutionStrategy implements ExecutionStrategy, ExchangeVenue {`, and add, right after the `private readonly logger = ...` line:

```ts
  readonly id: ExchangeType = 'binance';
  readonly label = 'Binance';
```

and, right after the `get isConfigured()` accessor:

```ts
  classifyError(err: unknown): OutcomeClass {
    return classifyHttpError(String((err as Error)?.message ?? err));
  }
```

- [ ] **Step 4: Run and see it pass**

Run: `npx jest -c jest.backend.config.js src/app/execution/venues src/app/execution/binance-execution.strategy.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/execution/binance-execution.strategy.ts arb-monitor/src/app/execution/venues/binance-venue.spec.ts
git commit -m "feat(backend): Binance strategy is the first exchange venue" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 6: ExecutionService routes by exchange

**Files:**
- Modify: `src/app/execution/execution.service.ts`
- Modify: `src/app/execution/execution.service.spec.ts`

- [ ] **Step 1: Update the spec first**

In `execution.service.spec.ts`:

Add to the imports: `import { classifyHttpError } from './venues/venue';` and `import { VenueRegistry } from './venues/venue-registry';`.

Replace the `setup` function with:

```ts
function setup(over: {
  strategy?: Record<string, unknown>;
  guardrails?: Record<string, unknown>;
  enabled?: Array<'binance' | 'okx' | 'kucoin' | 'mexc'>;
  extraVenues?: Array<Record<string, unknown>>;
} = {}) {
  const venueDouble = (id: string, label: string, extra: Record<string, unknown> = {}) => ({
    id,
    label,
    isConfigured: true,
    execute: jest.fn(filled),
    cancel: jest.fn(async () => null),
    getOrder: jest.fn(),
    getOpenOrders: jest.fn(async () => []),
    getAccountBalance: jest.fn(async () => []),
    getRecentTrades: jest.fn(async () => []),
    classifyError: (e: unknown) => classifyHttpError(String((e as Error)?.message ?? e)),
    ...extra,
  });
  const strategy = venueDouble('binance', 'Binance', over.strategy);
  const extra = (over.extraVenues ?? []).map((v) => venueDouble(String(v.id), String(v.label ?? v.id), v));
  const registry = new VenueRegistry([strategy as never, ...(extra as never[])], over.enabled ?? ['binance']);
  const gateway = { broadcastOrder: jest.fn(), broadcastFill: jest.fn() };
  const db = {
    isReady: false,
    saveOrder: jest.fn(async (_order: unknown) => undefined),
    saveFill: jest.fn(async (_fill: unknown) => undefined),
    loadFills: jest.fn(async () => []),
  };
  const guardrails = {
    check: jest.fn(async (_input: unknown) => ({ allowed: true, violations: [], notionalUsd: 120 })),
    ...over.guardrails,
  };
  const audit = { record: jest.fn(async () => undefined) };
  const service = new ExecutionService(registry, gateway as never, db as never, guardrails as never, audit as never);
  return { service, strategy, extra, gateway, db, guardrails, audit };
}
```

Replace the first test of `describe('ExecutionService.placeOrder', ...)` (`rejects any exchange other than binance`) with these four tests:

```ts
  it('rejects an unknown exchange (400) and never reaches an exchange', async () => {
    const { service, strategy, guardrails } = setup();
    await expect(service.placeOrder({ ...valid, exchange: 'coinbase' })).rejects.toBeInstanceOf(BadRequestException);
    expect(guardrails.check).not.toHaveBeenCalled();
    expect(strategy.execute).not.toHaveBeenCalled();
  });

  it('refuses an exchange that is not enabled on this server (400 exchange_not_enabled)', async () => {
    const { service, extra, guardrails, audit } = setup({ extraVenues: [{ id: 'okx', label: 'OKX' }] });
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'exchange_not_enabled' }),
    });
    expect(guardrails.check).not.toHaveBeenCalled();
    expect((extra[0] as any).execute).not.toHaveBeenCalled();
    expect(audit.record).toHaveBeenCalledWith(
      expect.objectContaining({ outcome: 'rejected', detail: expect.objectContaining({ code: 'exchange_not_enabled', exchange: 'okx' }) }),
    );
  });

  it('treats an enabled exchange with no adapter as not connected (409)', async () => {
    const { service, guardrails } = setup({ enabled: ['binance', 'okx'] });
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toBeInstanceOf(ConflictException);
    expect(guardrails.check).not.toHaveBeenCalled();
  });

  it('routes an order to the named exchange: guards, executes and stores it as that exchange', async () => {
    const { service, strategy, extra, guardrails, db } = setup({
      enabled: ['binance', 'okx'],
      extraVenues: [{ id: 'okx', label: 'OKX' }],
    });
    await service.placeOrder({ ...valid, exchange: 'okx' });
    expect((extra[0] as any).execute).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', symbol: 'BTCUSDT' }));
    expect(strategy.execute).not.toHaveBeenCalled();
    expect(guardrails.check).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', symbol: 'BTCUSDT' }));
    expect(db.saveOrder).toHaveBeenCalledWith(expect.objectContaining({ exchange: 'okx', status: 'filled' }));
  });

  it('names the exchange when it refuses or cannot confirm an order', async () => {
    const execute = jest.fn().mockRejectedValue(new Error('OKX POST /api/v5/trade/order -> HTTP 400: {"code":"51008"}'));
    const { service } = setup({ enabled: ['binance', 'okx'], extraVenues: [{ id: 'okx', label: 'OKX', execute }] });
    await expect(service.placeOrder({ ...valid, exchange: 'okx' })).rejects.toThrow(/OKX rejected the order/);
  });
```

Everything else in the file stays as it is: `setup({ strategy: ... })` still works, and the existing tests keep their meaning.

- [ ] **Step 2: Run and see it fail**

Run: `npx jest -c jest.backend.config.js src/app/execution/execution.service.spec.ts`
Expected: FAIL (the constructor takes a strategy, not a registry).

- [ ] **Step 3: Implement**

Replace `src/app/execution/execution.service.ts` with:

```ts
import {
  BadGatewayException, BadRequestException, ConflictException, Injectable, OnModuleInit,
  ServiceUnavailableException, UnprocessableEntityException,
} from '@nestjs/common';
import type { ExchangeType, ExecutionResult, Order, OrderSide, OrderType } from '@arb-monitor/shared-types';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import { VENUE_LABEL } from '../microstructure/tick';
import { AuditService } from '../settings/audit.service';
import { GuardrailService } from './guardrail.service';
import { OrderRequestError, parseOrderRequest } from './order-request';
import type { ExchangeVenue } from './venues/venue';
import { VenueRegistry } from './venues/venue-registry';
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

const notConnected = (exchange: ExchangeType) => ({
  code: 'exchange_not_connected',
  message: `Connect ${VENUE_LABEL[exchange]} in Settings before placing orders.`,
});

@Injectable()
export class ExecutionService implements OnModuleInit {
  private readonly orders = new Map<string, Order>();
  private readonly fills: any[] = [];
  /** Serialises placements: no two orders race the daily-limit check. */
  private tail: Promise<unknown> = Promise.resolve();

  constructor(
    private readonly venues: VenueRegistry,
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
    const label = VENUE_LABEL[req.exchange];

    if (!this.venues.isEnabled(req.exchange)) {
      await this.audit.record({
        ip, action: 'order.place', outcome: 'rejected',
        detail: { code: 'exchange_not_enabled', exchange: req.exchange, symbol: req.symbol },
      });
      throw new BadRequestException({
        code: 'exchange_not_enabled',
        message: `Orders on ${label} are switched off on this server.`,
      });
    }

    const venue = this.venues.get(req.exchange);
    if (!venue || !venue.isConfigured) {
      const nc = notConnected(req.exchange);
      await this.audit.record({
        ip, action: 'order.place', outcome: 'rejected',
        detail: { code: nc.code, exchange: req.exchange, symbol: req.symbol },
      });
      throw new ConflictException(nc);
    }

    let guard;
    try {
      guard = await this.guardrails.check({
        exchange: req.exchange, symbol: req.symbol, side: req.side, type: req.type, size: req.size, limitPrice: req.price,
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
        detail: { exchange: req.exchange, symbol: req.symbol, side: req.side, size: req.size, violations: guard.violations },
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
      exchange: req.exchange,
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
      const result = await venue.execute(order);
      this.wsGateway.broadcastOrder(result.order);

      await this.db.saveOrder({
        id: result.order.id,
        exchange: req.exchange,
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
          exchange: result.fill.exchange ?? req.exchange,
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
          orderId: result.order.id, exchange: req.exchange, symbol: req.symbol, side: req.side, type: req.type,
          size: req.size, notionalUsd: guard.notionalUsd, status: result.order.status,
        },
      });
      return result;
    } catch (error) {
      const message = String((error as Error)?.message ?? error);
      // A definitive refusal (the venue says so) is stored as failed. Anything else (timeout, 5xx, network)
      // is ambiguous: the order may exist, so it is stored as unknown and still counts toward the daily limit.
      const definitive = venue.classifyError(error) === 'definitive';
      order.status = 'failed';
      order.reason = definitive ? message.slice(0, 300) : `Not confirmed by ${label} — it may have been placed`;
      order.updatedAt = new Date().toISOString();
      this.wsGateway.broadcastOrder(order);

      await this.db.saveOrder({
        id: order.id, exchange: req.exchange, symbol: req.symbol, side: order.side, type: order.type,
        size: order.size, price: order.price,
        status: definitive ? 'failed' : 'unknown',
        requestedSize: order.requestedSize, filledSize: order.filledSize,
        notionalUsd: definitive ? undefined : guard.notionalUsd ?? undefined,
      });
      await this.audit.record({
        ip, action: 'order.place', outcome: 'error',
        detail: { exchange: req.exchange, symbol: req.symbol, side: req.side, size: req.size, definitive, message: message.slice(0, 200) },
      });

      throw new BadGatewayException({
        code: definitive ? 'exchange_rejected' : 'exchange_unconfirmed',
        message: definitive
          ? `${label} rejected the order: ${message.slice(0, 250)}`
          : `${label} did not confirm the order. It may or may not have been placed — check your ${label} open orders and trade history before retrying.`,
      });
    }
  }

  async cancelOrder(orderId: string, ctx: RequestContext = {}): Promise<Order | null> {
    const venue = this.binance();
    const result = await venue.cancel(orderId);
    if (result) this.wsGateway.broadcastOrder(result);
    await this.audit.record({
      ip: ctx.ip ?? null, action: 'order.cancel', outcome: result ? 'ok' : 'error', detail: { orderId },
    });
    return result;
  }

  getOrder(id: string): Order | undefined {
    return this.orders.get(id);
  }

  async getOpenOrders(exchange?: string): Promise<Order[]> {
    return this.binance().getOpenOrders(exchange as never);
  }

  /** Live Binance account balances (wallet view). */
  async getAccountBalance(): Promise<Array<{ asset: string; free: number; locked: number }>> {
    const s = this.binance() as unknown as {
      getAccountBalance?: () => Promise<Array<{ asset: string; free: number; locked: number }>>;
    };
    return s.getAccountBalance ? s.getAccountBalance() : [];
  }

  /** Live Binance trade history for the default symbol. */
  async getRecentTrades(limit = 20): Promise<unknown[]> {
    const s = this.binance() as unknown as { getRecentTrades?: (limit?: number) => Promise<unknown[]> };
    return s.getRecentTrades ? s.getRecentTrades(limit) : [];
  }

  getAllFills(): any[] {
    return [...this.fills].reverse();
  }

  isLiveConfigured(): boolean {
    return this.venues.get('binance')?.isConfigured ?? false;
  }

  /** The read and cancel paths are still Binance-only; they land per exchange in the later adapter plans. */
  private binance(): ExchangeVenue {
    const venue = this.venues.get('binance');
    if (!venue || !venue.isConfigured) throw new ConflictException(notConnected('binance'));
    return venue;
  }
}
```

- [ ] **Step 4: Run and see it pass**

Run: `npx jest -c jest.backend.config.js src/app/execution/execution.service.spec.ts`
Expected: PASS. (The module still wires the old strategy token until Task 8; unit tests do not need it.)

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/execution/execution.service.ts arb-monitor/src/app/execution/execution.service.spec.ts
git commit -m "feat(backend): route orders to the named exchange through the venue registry" -m "Orders may name any exchange; one that is not enabled is refused (400) and one with no adapter or no keys is not connected (409). Binance behaviour is unchanged." -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 7: Reference price per exchange

**Files:**
- Modify: `src/app/microstructure/microstructure.service.ts` and `.spec.ts`
- Modify: `src/app/execution/guardrail.ts`, `guardrail.service.ts`, `guardrail.service.spec.ts`

- [ ] **Step 1: Write the failing tests**

Append to `src/app/microstructure/microstructure.service.spec.ts` (it already imports `MicrostructureService` and defines `END`):

```ts
describe('MicrostructureService.referenceQuote', () => {
  const fresh = (state = 'live', lastMessageAgeMs = 2_000) => {
    const svc = new MicrostructureService();
    svc.clock = () => END;
    // A quiet market stores no new tick, so the quote is old while the feed is alive.
    svc.ingest({ venue: 'okx', t: END - 600_000, bid: 86_000, ask: 86_001 });
    (svc as any).feeds.set('okx', { state, lastMessageAt: END - lastMessageAgeMs });
    return svc;
  };

  it('returns the latest best bid and ask while the feed is live and recently heard from', () => {
    expect(fresh().referenceQuote('okx', 10_000)).toEqual({ bid: 86_000, ask: 86_001 });
  });

  it('refuses when the feed has been silent for longer than the limit', () => {
    expect(fresh('live', 20_000).referenceQuote('okx', 10_000)).toBeNull();
  });

  it('refuses when the feed is not live', () => {
    expect(fresh('stale').referenceQuote('okx', 10_000)).toBeNull();
    expect(fresh('reconnecting').referenceQuote('okx', 10_000)).toBeNull();
  });

  it('refuses for a venue with no feed or no quote yet', () => {
    const svc = new MicrostructureService();
    svc.clock = () => END;
    expect(svc.referenceQuote('mexc', 10_000)).toBeNull();
    (svc as any).feeds.set('mexc', { state: 'live', lastMessageAt: END - 1_000 });
    expect(svc.referenceQuote('mexc', 10_000)).toBeNull();
  });
});
```

Replace the `make` helper and add tests in `src/app/execution/guardrail.service.spec.ts`. New `make`:

```ts
function make(opts: { ticker?: unknown; spent?: number; quote?: unknown; symbol?: string } = {}) {
  const limits = { get: jest.fn(async () => DEFAULT_LIMITS) };
  const db = { dailyNotionalSince: jest.fn(async (_since: Date) => opts.spent ?? 0) };
  const market = { getTickerSnapshot: jest.fn(() => (opts.ticker === undefined ? ticker() : opts.ticker)) };
  const micro = {
    symbol: opts.symbol ?? 'BTCUSDT',
    referenceQuote: jest.fn((_venue: string, _maxAgeMs: number) => (opts.quote === undefined ? { bid: 59980, ask: 60020 } : opts.quote)),
  };
  return { svc: new GuardrailService(limits as never, db as never, market as never, micro as never), db, market, micro };
}
```

Add inside the `describe`:

```ts
  it('prices an order on another exchange from that exchange\'s own live quote', async () => {
    const { svc, micro } = make();
    const buyR = await svc.check({ ...buy, exchange: 'okx' });
    expect(buyR.allowed).toBe(true);
    expect(buyR.notionalUsd).toBeCloseTo(0.002 * 60020, 6);
    expect(micro.referenceQuote).toHaveBeenCalledWith('okx', expect.any(Number));
    const sellR = await svc.check({ ...buy, exchange: 'mexc', side: 'sell' });
    expect(sellR.notionalUsd).toBeCloseTo(0.002 * 59980, 6);
  });

  it('does not use the Binance ticker for another exchange', async () => {
    const { svc, market } = make({ quote: null });
    const r = await svc.check({ ...buy, exchange: 'kucoin' });
    expect(r.allowed).toBe(false);
    expect(r.violations.join(' ')).toMatch(/No fresh reference price/);
    expect(market.getTickerSnapshot).not.toHaveBeenCalled();
  });

  it('refuses another exchange for a symbol the feeds do not track', async () => {
    const { svc, micro } = make({ symbol: 'ETHUSDT' });
    const r = await svc.check({ ...buy, exchange: 'okx' });
    expect(r.allowed).toBe(false);
    expect(micro.referenceQuote).not.toHaveBeenCalled();
  });

  it('refuses another exchange when the live feed service is not available', async () => {
    const limits = { get: jest.fn(async () => DEFAULT_LIMITS) };
    const db = { dailyNotionalSince: jest.fn(async () => 0) };
    const market = { getTickerSnapshot: jest.fn(() => ticker()) };
    const svc = new GuardrailService(limits as never, db as never, market as never);
    expect((await svc.check({ ...buy, exchange: 'okx' })).allowed).toBe(false);
  });
```

- [ ] **Step 2: Run and see them fail**

Run: `npx jest -c jest.backend.config.js src/app/microstructure/microstructure.service.spec.ts src/app/execution/guardrail.service.spec.ts`
Expected: FAIL (`referenceQuote` does not exist; `exchange` is not part of the guard input).

- [ ] **Step 3: Implement**

In `microstructure.service.ts`, add this method right after `ingest(...)`:

```ts
  /**
   * The best bid/ask of a venue for the order guardrail: the latest stored quote, but only while that
   * venue's feed is live and has delivered a message within `maxAgeMs`. The age is that of the last
   * MESSAGE, not the last stored tick: a quiet market stores no new tick, and its quote is still current.
   */
  referenceQuote(venue: ExchangeType, maxAgeMs: number): { bid: number; ask: number } | null {
    const feed = this.feeds.get(venue);
    const latest = this.store.latest(venue);
    if (!feed || !latest || feed.state !== 'live' || feed.lastMessageAt === null) return null;
    if (this.clock() - feed.lastMessageAt > maxAgeMs) return null;
    return { bid: latest.bid, ask: latest.ask };
  }
```

In `guardrail.ts` add `exchange?: ExchangeType;` as the first field of `GuardInput` (document: "defaults to binance"), and `import type { ExchangeType } from '@arb-monitor/shared-types';` at the top.

Replace `guardrail.service.ts` with:

```ts
import { Injectable } from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { appConfig } from '../config';
import { DatabaseService } from '../database/database.service';
import { MarketStreamService } from '../market/market-stream.service';
import { MicrostructureService } from '../microstructure/microstructure.service';
import { LimitsService } from '../settings/limits.service';
import { dailyWindowStart } from './daily-window';
import { evaluateOrder, GuardInput, GuardResult } from './guardrail';

@Injectable()
export class GuardrailService {
  constructor(
    private readonly limits: LimitsService,
    private readonly db: DatabaseService,
    private readonly market: MarketStreamService,
    private readonly micro?: MicrostructureService,
  ) {}

  /** Throws DatabaseUnavailableError when limits or the ledger cannot be read (fail closed). */
  async check(input: GuardInput): Promise<GuardResult> {
    const limits = await this.limits.get();
    const spentTodayUsd = await this.db.dailyNotionalSince(dailyWindowStart(new Date()));
    return evaluateOrder(input, { limits, referencePrice: this.referencePrice(input), spentTodayUsd });
  }

  /** Best ask (buy) / bid (sell) from the exchange's live feed, or null if missing, stale or for another symbol. */
  private referencePrice(input: GuardInput): number | null {
    const exchange = input.exchange ?? 'binance';
    return exchange === 'binance' ? this.binancePrice(input) : this.otherVenuePrice(exchange, input);
  }

  private binancePrice(input: GuardInput): number | null {
    const t = this.market.getTickerSnapshot();
    if (!t || t.symbol !== input.symbol) return null;
    const fresh = t.receivedAt !== undefined && Date.now() - t.receivedAt <= appConfig.feedStaleAfterMs;
    if (!fresh) return null;
    const price = input.side === 'buy' ? t.askPrice : t.bidPrice;
    return Number.isFinite(price) && price > 0 ? price : null;
  }

  /** OKX, KuCoin, MEXC: the latest quote of that venue's recorded live feed, only for the instrument the feeds track. */
  private otherVenuePrice(exchange: ExchangeType, input: GuardInput): number | null {
    if (!this.micro || input.symbol !== this.micro.symbol) return null;
    const q = this.micro.referenceQuote(exchange, appConfig.feedStaleAfterMs);
    if (!q) return null;
    const price = input.side === 'buy' ? q.ask : q.bid;
    return Number.isFinite(price) && price > 0 ? price : null;
  }
}
```

- [ ] **Step 4: Run and see them pass**

Run: `npx jest -c jest.backend.config.js src/app/microstructure src/app/execution/guardrail.service.spec.ts src/app/execution/guardrail.spec.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add arb-monitor/src/app/microstructure/microstructure.service.ts arb-monitor/src/app/microstructure/microstructure.service.spec.ts arb-monitor/src/app/execution/guardrail.ts arb-monitor/src/app/execution/guardrail.service.ts arb-monitor/src/app/execution/guardrail.service.spec.ts
git commit -m "feat(backend): guardrail prices each exchange from its own live feed" -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
```

---

### Task 8: Wire the module, remove the dead token, run every gate

**Files:**
- Modify: `src/app/execution/execution.module.ts`
- Delete: `src/app/execution/execution.strategy.ts`

- [ ] **Step 1: Confirm nothing else uses the abstract token**

Run: `grep -rn "execution.strategy'" src --include=*.ts`
Expected: only `execution.module.ts` (and nothing else; if a spec imports it, update that spec to the registry first).

- [ ] **Step 2: Rewire the module**

Replace `src/app/execution/execution.module.ts` with:

```ts
import { Module } from '@nestjs/common';
import { MarketStreamModule } from '../market/market-stream.module';
import { MicrostructureModule } from '../microstructure/microstructure.module';
import { SettingsCoreModule } from '../settings/settings-core.module';
import { BinanceExecutionStrategy } from './binance-execution.strategy';
import { ExecutionController } from './execution.controller';
import { ExecutionService } from './execution.service';
import { GuardrailService } from './guardrail.service';
import { parseEnabledVenues } from './venues/enabled-venues';
import { VenueRegistry } from './venues/venue-registry';
import { WsEventsGateway } from './ws-events.gateway';

/**
 * Credentials come from the database (SettingsModule/CredentialsService), never from
 * environment variables. Module graph: Settings → Execution → SettingsCore (no cycle).
 * ENABLED_VENUES (default "binance") decides which exchanges may place orders at all.
 */
@Module({
  imports: [SettingsCoreModule, MarketStreamModule, MicrostructureModule],
  controllers: [ExecutionController],
  providers: [
    ExecutionService,
    WsEventsGateway,
    BinanceExecutionStrategy,
    GuardrailService,
    {
      provide: VenueRegistry,
      useFactory: (binance: BinanceExecutionStrategy) =>
        new VenueRegistry([binance], parseEnabledVenues(process.env.ENABLED_VENUES)),
      inject: [BinanceExecutionStrategy],
    },
  ],
  exports: [ExecutionService, WsEventsGateway, BinanceExecutionStrategy, VenueRegistry],
})
export class ExecutionModule {}
```

Delete the dead file: `git rm src/app/execution/execution.strategy.ts`.

- [ ] **Step 3: Type-check, full tests, and a boot smoke test**

Run: `npx tsc -p tsconfig.build.json --noEmit` — Expected: exits 0.
Run: `npx jest -c jest.backend.config.js 2>&1 | tail -8` — Expected: every suite passes (the count is the previous 56 plus the new `venues` and `binance-venue` suites).
Run the backend on spare ports and prove Nest can build the module graph and still refuses non-Binance orders:

```bash
npx tsc -p tsconfig.build.json && (PORT=3990 HOST=127.0.0.1 SSE_PORT=3991 DATABASE_URL=postgres://demo:demo@127.0.0.1:1/demo ARB_MASTER_KEY=$(node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))") node dist-temp/src/main.js > /tmp/venue-smoke.log 2>&1 & echo $! > /tmp/venue-smoke.pid); sleep 8
curl -s -X POST http://127.0.0.1:3990/api/execution/place -H 'content-type: application/json' -d '{"exchange":"okx","symbol":"BTCUSDT","side":"buy","type":"market","size":0.001}'
curl -s -X POST http://127.0.0.1:3990/api/execution/place -H 'content-type: application/json' -d '{"exchange":"binance","symbol":"BTCUSDT","side":"buy","type":"market","size":0.001}'
curl -s -X POST http://127.0.0.1:3990/api/execution/place -H 'content-type: application/json' -d '{"exchange":"coinbase","symbol":"BTCUSDT","side":"buy","type":"market","size":0.001}'
```

Expected, in order: `exchange_not_enabled` (400), `exchange_not_connected` (409, Binance has no key), `exchange_not_supported` (400). No order reaches any exchange. Then stop the process by its PID after confirming its command line: `cat /tmp/venue-smoke.pid`, then PowerShell `Get-CimInstance Win32_Process -Filter "ProcessId=<pid>"`, then `Stop-Process -Id <pid>`. Never stop by image name.

- [ ] **Step 4: Commit**

```bash
git add arb-monitor/src/app/execution/execution.module.ts
git commit -m "feat(backend): wire the venue registry; remove the single-strategy token" -m "ENABLED_VENUES (default binance) now gates every exchange. No new exchange is enabled or added by this change." -m "Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>"
git status --short
```
Expected: clean working tree.

---

## Self-review

**Spec coverage** (spec sections this plan owns): venue adapter interface and registry (Task 1, 5, 6); `ENABLED_VENUES` safety switch (Task 1, 8); per-exchange constants and signing (explicitly later plans); outcome classes carried over (Task 1, 5, 6); credentials passphrase column and exchange-bound encryption (Task 3, 4); limits and reference price per exchange (Task 7); symbol mapping rule for OKX and KuCoin (Task 2); Binance behaviour unchanged (Tasks 5, 6, 8 keep every existing test). Not in this plan, by design: Settings API per exchange, key validation per exchange, the three adapters, the UI, the two-leg ticket, deploy steps.

**Placeholder scan:** none; every code step is complete. The one value to read at run time is the final suite count in Task 8.

**Type consistency:** `ExchangeVenue` members (`id`, `label`, `isConfigured`, `execute`, `cancel`, `getOrder`, `getOpenOrders`, `classifyError`) match what `BinanceExecutionStrategy` provides after Task 5 and what the spec doubles provide in Task 6. `VenueRegistry` methods (`isEnabled`, `get`, `enabledIds`) are used exactly so in `ExecutionService`. `GuardInput.exchange` is optional and defaults to binance in `GuardrailService`. `StoredCredential.apiPassphraseEnc` is optional and nullable everywhere it is read or written.
