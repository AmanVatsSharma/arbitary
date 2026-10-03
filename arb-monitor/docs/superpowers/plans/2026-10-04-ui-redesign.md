# UI: professional redesign on real data, with Settings and a guarded Trade flow — Implementation Plan (Plan 2 of 3)

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.
> **Project rules that override the skills:** track work in `bd` (not TodoWrite); **do not commit or push unless the owner asks**; do not spawn sub-agents unless the owner asks, so this plan is executed inline. Every task ends with a *Checkpoint*, not a commit.

**Goal:** Replace the "kids' dashboard" with a sober, modern, icon-only terminal UI whose every number comes from Binance, the live feed, or the order ledger — including a Settings screen where the client connects his Binance API keys and a Trade flow that can only place real orders.

**Architecture:** One `AppShell` (sidebar + top bar) wraps six routes. A thin, typed data layer (`apiFetch` → `ApiError` → `describeError`, plus a polling `useResource` hook) talks to the finished backend through allow-listed catch-all proxy routes that forward the real client IP. The design system is a token file + a handful of primitives; the existing real-data components (`QuotesMatrix`, `ArbOpportunities`, `StatusBar`, `LatencyCard`, `SummaryTable`, `Sparkline`) keep their logic and are restyled. All local fiction (the trading store, auto-trade, risk, PnL panels, dual-leg) is deleted.

**Tech Stack:** Next.js 15.5 (app router, standalone output), React 19, TypeScript ~5.9, `lucide-react`, `@fontsource-variable/inter` + `@fontsource-variable/jetbrains-mono`, CSS Modules + CSS variables, Jest (via `jest.backend.config.js`) for pure logic, Playwright MCP for visual verification.

**Spec:** `docs/superpowers/specs/2026-10-02-real-trading-redesign-design.md` §5. **Backend contract:** `docs/superpowers/plans/2026-10-03-backend-real-trading.md` (built and verified).

**Conventions:** run from `arb-monitor/` unless a task says `arb-monitor-ui/`. Pure-logic tests: `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib`. UI type check: `(cd arb-monitor-ui && npm run typecheck)` (from `arb-monitor/`). UI build: `cd arb-monitor-ui && npx next build`.

**How this plan differs from Plan 1 (deliberately):** Plan 1 was logic, so every step carried complete code. Here, **logic and safety-critical tasks (2–5, the order-ticket state, error mapping) carry complete code and tests**; **visual tasks (6–13) are specified by contract** — exact files, props, states, user-facing copy, tokens, and acceptance criteria — and are implemented at execution time with the `frontend-design` skill, then verified by screenshots (Task 14). A visual component's correctness criterion is "looks right and behaves right in a browser", which a pre-written code block cannot establish. No task says "TBD"; each visual task has concrete, checkable acceptance criteria.

**Decisions fixed by the owner (do not re-open):** open site, no login; limits editable in Settings (fat-finger guard, the UI says so); Binance is the only execution venue (OKX/KuCoin/MEXC remain price feeds); Dual-Leg removed; Auto-trade hidden/removed; no emoji, icons only.

**Findings that shaped this plan (from reading the code):**
1. `Sidebar.tsx` and 7 other components are never rendered; `app/page.tsx` is a self-contained tab app with its own inline sidebar; other routes have no shell.
2. The trading store holds invented state: `autoTrade` defaults, `risk.healthy = true`, a `pnlSummary` that is never filled (so "Session PnL" is permanently $0), and `useOrders` re-pushes every open order into the store every 2 s without de-duplicating.
3. `TradeHistory` shows hard-coded `0` Net %/PnL and a fixed `BTCUSDT` pair; `OrderPanel` auto-selects an exchange by latency rank although only Binance executes.
4. `/api/auto-trade` has no backend; `/risk` and `/analytics` render store fiction.
5. The proxy routes wrap backend errors into `{error: text}`, discarding the structured `code`/`message`/`violations` the backend now returns.
6. The UI depends on `next`/`react` that no `package.json` declares, and the deployed build needs a hand-made scratch dir.

---

## Information architecture (final)

| Route | Purpose | Data (all real) |
|---|---|---|
| `/` Overview | KPIs, best route, quotes | SSE stream; `/api/portfolio/summary`; `/api/trades/stats` |
| `/market` | Quotes matrix + ranked routes (informational) | SSE stream |
| `/trade` | Order ticket → review → result; open orders; recent fills | `/api/settings/{exchange,limits,usage}`, `/api/trades/*`, SSE reference price |
| `/account` | Balances with real valuation; Binance trade history | `/api/portfolio/summary`, `/api/execution/my-trades` |
| `/system` | Venue latency and feed health | SSE stream |
| `/settings` | Binance connection, order limits, recent changes | `/api/settings/*` |

Redirects: `/dashboard/quotes → /market`, `/system/settings → /settings`. **Removed:** `/risk`, `/analytics` (rendered invented data). Sidebar order: Overview, Market, Trade, Account, System, Settings (icons: LayoutDashboard, CandlestickChart, ArrowLeftRight, Wallet, Activity, Settings).

## Design language (tokens are the source of truth — Task 6)

Dark neutral, flat, hairline borders, no glass/glow/gradients, one steel-blue accent, green/red only for buy/sell and gain/loss, amber only for warnings; Inter 13 px UI, JetBrains Mono tabular numerals for every price/quantity (right-aligned); 6 px panel radius, 4 px controls; 36 px table rows; motion limited to 120 ms hover/focus and respects `prefers-reduced-motion`; shadows only on dialogs.

## File map

**Create (UI)**
`arb-monitor-ui/package.json`, `next.config.mjs`, `dev/fixture-backend.mjs` · `src/app/{market,trade,account,system,settings}/page.tsx` (+ `layout.tsx`, `global.css`, `page.tsx` rewritten) · `src/app/api/{settings,execution,trades,portfolio}/[...path]/route.ts` · `src/lib/{api,error-messages,order-math,resource-reducer,use-resource,backend-proxy,toast-store}.ts` + `*.spec.ts` · `src/lib/no-emoji.spec.ts` · `src/hooks/{useExchangeStatus,useLimits,useUsage,useAccount,useOpenOrders,useFills,useSessionStats,useAudit}.ts` · `src/components/shell/*`, `ui/*`, `market/*`, `trade/*`, `account/*`, `settings/*`, `system/*`
**Create (backend):** `GET /api/settings/usage` in `src/app/settings/settings.controller.ts`
**Modify:** `jest.backend.config.js`, `arb-monitor-ui/tsconfig.json`, `arb-monitor-ui/src/lib/{format,exchange-meta}.ts`, `src/hooks/{useEventStream,useMarketStream}.ts` (kept), `src/lib/stream-store.ts` (kept)
**Delete:** `arb-monitor-ui/{project.json,next.config.js,.swcrc,index.d.ts,.eslintrc.json}`, `src/app/{risk,analytics,dashboard,system/settings}`, `src/app/api/{auto-trade,binance,reports,hello,trades/route.ts,trades/fills,trades/stats,execution/account,execution/config,execution/my-trades}`, `src/components/{Sidebar,KpiStrip,BestOpportunity,HeatmapMatrix,NetPctChart,OpportunityLog,RouteMatrix,TopOpportunities,DualLegPanel,AutoTradePanel,RiskPanel,PnLDashboard,OrderPanel,TradeHistory,BinancePanel,ErrorBoundary?}` + their CSS modules, `src/lib/trading-store.ts`, `src/hooks/{useTrading,useLiveLatencyRanks}.ts`

---

### Task 1: Make the UI buildable from the repo (declare dependencies, drop the Nx leftovers)

**Files:**
- Create: `arb-monitor-ui/package.json`, `arb-monitor-ui/next.config.mjs`
- Modify: `arb-monitor-ui/tsconfig.json`
- Delete: `arb-monitor-ui/{next.config.js,project.json,.swcrc,index.d.ts,.eslintrc.json}`

- [ ] **Step 1: Write `package.json`** (UI keeps its own `node_modules`, so a root `npm install` can never prune it again)

```json
{
  "name": "arb-monitor-ui",
  "version": "0.1.0",
  "private": true,
  "scripts": {
    "dev": "next dev -p 3001",
    "build": "next build",
    "start": "next start -p 3101",
    "typecheck": "tsc --noEmit"
  },
  "dependencies": {
    "@fontsource-variable/inter": "^5.2.0",
    "@fontsource-variable/jetbrains-mono": "^5.2.0",
    "lucide-react": "^0.540.0",
    "next": "15.5.27",
    "react": "^19.0.0",
    "react-dom": "^19.0.0"
  },
  "devDependencies": {
    "@types/node": "^22",
    "@types/react": "^19",
    "@types/react-dom": "^19",
    "typescript": "~5.9.0"
  }
}
```

- [ ] **Step 2: Write `next.config.mjs`**

```js
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));

/** @type {import('next').NextConfig} */
export default {
  reactStrictMode: true,
  output: 'standalone',
  // The UI imports shared types from ../shared-types/src (outside this folder).
  experimental: { externalDir: true },
  // Trace from the monorepo workspace root so the standalone bundle is self-contained.
  outputFileTracingRoot: path.join(here, '..'),
  images: { unoptimized: true },
  eslint: { ignoreDuringBuilds: true },
  async redirects() {
    return [
      { source: '/dashboard/quotes', destination: '/market', permanent: true },
      { source: '/system/settings', destination: '/settings', permanent: true },
    ];
  },
};
```

- [ ] **Step 3: Rewrite `tsconfig.json`** (self-contained; no Nx base, no `@nx/next` typings)

```json
{
  "compilerOptions": {
    "target": "es2017",
    "lib": ["dom", "dom.iterable", "esnext"],
    "jsx": "preserve",
    "strict": true,
    "noEmit": true,
    "esModuleInterop": true,
    "module": "esnext",
    "moduleResolution": "bundler",
    "resolveJsonModule": true,
    "isolatedModules": true,
    "allowJs": true,
    "skipLibCheck": true,
    "incremental": true,
    "plugins": [{ "name": "next" }],
    "paths": {
      "@/*": ["./src/*"],
      "@arb-monitor/shared-types": ["../shared-types/src/index.ts"]
    }
  },
  "include": ["next-env.d.ts", "**/*.ts", "**/*.tsx", ".next/types/**/*.ts"],
  "exclude": ["node_modules", "**/*.spec.ts", "dev"]
}
```

- [ ] **Step 4: Delete the Nx leftovers** — `git rm`-style removal is not needed (nothing is committed); delete with the file tools: `next.config.js`, `project.json`, `.swcrc`, `index.d.ts`, `.eslintrc.json`.

- [ ] **Step 5: Install and build the CURRENT UI as a spike** (proves `externalDir` + standalone work before any redesign)

Run (from `arb-monitor/arb-monitor-ui/`): `npm install --no-audit --no-fund` then `npx next build 2>&1 | tail -25`.
Expected: `Compiled successfully`, all routes listed, `.next/standalone` exists. **If `externalDir` or tracing fails**, fall back to a scripted scratch build: create `arb-monitor-ui/scripts/build-standalone.mjs` that copies `src`, `public`, `shared-types/src` into a temp dir (shared-types *inside* the UI dir, tsconfig path `./shared-types/src/index.ts`), writes this config and package.json, runs `npm install` + `next build`, copies `.next/static` and `public` into `.next/standalone`, deletes `node_modules/@img` and `node_modules/sharp`, and tars the result. Record which path was taken in CLAUDE.md (Task 15).

- [ ] **Step 6: Locate the standalone server entry** — run `find .next/standalone -name server.js -not -path "*/node_modules/*"`; note the path (with `outputFileTracingRoot` one level up it is `.next/standalone/arb-monitor-ui/server.js`). Plan 3 uses it in the pm2 definition.

- [ ] **Step 7: Checkpoint** — `(cd arb-monitor-ui && npm run typecheck)` from `arb-monitor/` → no output.

---

### Task 2: API client, error mapping, ticket checks (pure logic, TDD)

**Files:**
- Modify: `jest.backend.config.js`
- Create: `arb-monitor-ui/src/lib/{api,error-messages,order-math}.ts` and their `.spec.ts`

- [ ] **Step 1: Let the backend jest config run UI logic specs**

```js
// jest.backend.config.js
module.exports = {
  testEnvironment: 'node',
  testMatch: [
    '<rootDir>/src/**/*.spec.ts',
    '<rootDir>/arb-monitor-ui/src/lib/**/*.spec.ts',
  ],
  transform: {
    '^.+[.]ts$': ['ts-jest', { tsconfig: 'tsconfig.build.json' }],
  },
};
```
UI logic specs must import with **relative** paths only (no `@/` alias, no React).

- [ ] **Step 2: Write the failing test for the API client**

```ts
// arb-monitor-ui/src/lib/api.spec.ts
import { ApiError, apiFetch, toApiError } from './api';

const reply = (status: number, body: unknown) => ({
  ok: status < 400,
  status,
  text: async () => (body === null ? '' : typeof body === 'string' ? body : JSON.stringify(body)),
});

describe('toApiError', () => {
  it('keeps the backend code, message and violations', () => {
    const e = toApiError(422, { code: 'order_limits_exceeded', message: 'too big', violations: ['a', 'b'] });
    expect(e).toBeInstanceOf(ApiError);
    expect(e).toMatchObject({ status: 422, code: 'order_limits_exceeded', message: 'too big', violations: ['a', 'b'] });
  });
  it('falls back to the legacy {error} shape', () => {
    expect(toApiError(500, { error: 'boom' }).message).toBe('boom');
  });
  it('invents sensible codes from the status when the body has none', () => {
    expect(toApiError(404, null).code).toBe('not_found');
    expect(toApiError(503, null).code).toBe('server_error');
    expect(toApiError(400, null).code).toBe('request_failed');
  });
  it('uses raw text when the body is not JSON, truncated', () => {
    expect(toApiError(502, null, 'x'.repeat(500)).message.length).toBe(200);
  });
  it('ignores non-string violations', () => {
    expect(toApiError(422, { violations: ['ok', 3, null] }).violations).toEqual(['ok']);
  });
});

describe('apiFetch', () => {
  const realFetch = global.fetch;
  afterEach(() => { global.fetch = realFetch; });

  it('returns parsed JSON on success and never caches', async () => {
    const f = jest.fn().mockResolvedValue(reply(200, { a: 1 }));
    global.fetch = f as never;
    expect(await apiFetch('/api/x')).toEqual({ a: 1 });
    expect(f.mock.calls[0][1]).toMatchObject({ cache: 'no-store' });
  });
  it('returns null for an empty body', async () => {
    global.fetch = jest.fn().mockResolvedValue(reply(200, null)) as never;
    expect(await apiFetch('/api/x')).toBeNull();
  });
  it('sends JSON with a content type when `json` is given', async () => {
    const f = jest.fn().mockResolvedValue(reply(200, {}));
    global.fetch = f as never;
    await apiFetch('/api/x', { method: 'PUT', json: { k: 'v' } });
    const [, init] = f.mock.calls[0];
    expect(init.headers['Content-Type']).toBe('application/json');
    expect(init.body).toBe('{"k":"v"}');
  });
  it('throws a structured ApiError for HTTP errors', async () => {
    global.fetch = jest.fn().mockResolvedValue(reply(409, { code: 'exchange_not_connected', message: 'Connect Binance' })) as never;
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ status: 409, code: 'exchange_not_connected' });
  });
  it('maps a network failure to code network_error', async () => {
    global.fetch = jest.fn().mockRejectedValue(new TypeError('fetch failed')) as never;
    await expect(apiFetch('/api/x')).rejects.toMatchObject({ status: 0, code: 'network_error' });
  });
  it('rethrows aborts untouched so callers can ignore them', async () => {
    const abort = Object.assign(new Error('aborted'), { name: 'AbortError' });
    global.fetch = jest.fn().mockRejectedValue(abort) as never;
    await expect(apiFetch('/api/x')).rejects.toBe(abort);
  });
});
```

- [ ] **Step 3: Write the failing test for error descriptions**

```ts
// arb-monitor-ui/src/lib/error-messages.spec.ts
import { ApiError } from './api';
import { describeError } from './error-messages';

const err = (code: string, message = 'm', violations: string[] = []) => new ApiError(422, code, message, violations);

describe('describeError', () => {
  it('sends the user to Settings when Binance is not connected', () => {
    const d = describeError(err('exchange_not_connected'));
    expect(d.title).toBe('Binance is not connected');
    expect(d.action).toEqual({ label: 'Open Settings', href: '/settings' });
  });
  it('lists the violated limits', () => {
    const d = describeError(err('order_limits_exceeded', 'ignored', ['over per-order', 'over daily']));
    expect(d.title).toBe('Order blocked by your limits');
    expect(d.detail).toBe('over per-order; over daily');
  });
  it('treats an unconfirmed order as a warning that tells the user to check Binance', () => {
    const d = describeError(err('exchange_unconfirmed', 'It may or may not have been placed'));
    expect(d.severity).toBe('warning');
    expect(d.detail).toMatch(/may or may not have been placed/);
  });
  it.each([
    ['exchange_rejected', 'Binance rejected the order'],
    ['withdrawals_enabled', 'This key can withdraw funds'],
    ['cannot_trade', 'This key cannot trade'],
    ['binance_rejected', 'Binance rejected the key'],
    ['binance_unreachable', 'Binance is unreachable'],
    ['database_unavailable', 'Service unavailable'],
    ['master_key_missing', 'Key storage is not configured'],
    ['network_error', 'Network error'],
    ['exchange_not_supported', 'Invalid order'],
    ['symbol_required', 'Invalid order'],
    ['invalid_limits', 'Invalid input'],
    ['base_url_not_allowed', 'Invalid input'],
  ])('maps %s to "%s"', (code, title) => {
    expect(describeError(err(code)).title).toBe(title);
  });
  it('shows the backend message for unknown codes', () => {
    expect(describeError(err('something_new', 'Details here'))).toMatchObject({ title: 'Request failed', detail: 'Details here' });
  });
  it('handles non-ApiError values without leaking internals', () => {
    expect(describeError(new Error('secret stack'))).toMatchObject({ title: 'Something went wrong', severity: 'error' });
    expect(describeError('weird').detail).not.toContain('weird');
  });
});
```

- [ ] **Step 4: Write the failing test for the ticket pre-flight** (advisory; the backend remains the authority)

```ts
// arb-monitor-ui/src/lib/order-math.spec.ts
import { checkTicket, TicketContext, TicketInput } from './order-math';

const limits = { symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 };
const ctx = (over: Partial<TicketContext> = {}): TicketContext => ({
  limits, spentTodayUsd: 0, referencePrice: 60000, trackedSymbol: 'BTCUSDT', connected: true, ...over,
});
const t = (over: Partial<TicketInput> = {}): TicketInput => ({
  side: 'buy', type: 'market', symbol: 'BTCUSDT', sizeText: '0.002', priceText: '', ...over,
});

describe('checkTicket', () => {
  it('accepts a small market order and estimates its value from the live price', () => {
    const r = checkTicket(t(), ctx());
    expect(r.ok).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(120, 6);
    expect(r.problems).toEqual([]);
  });
  it('blocks everything while Binance is not connected', () => {
    expect(checkTicket(t(), ctx({ connected: false })).problems.join(' ')).toMatch(/Connect Binance/);
  });
  it.each(['', '0', '-1', 'abc', 'Infinity'])('rejects size %p', (sizeText) => {
    expect(checkTicket(t({ sizeText }), ctx()).problems.join(' ')).toMatch(/size/i);
  });
  it('only allows market orders on the tracked symbol', () => {
    const r = checkTicket(t({ symbol: 'ETHUSDT' }), ctx({ limits: { ...limits, symbols: ['BTCUSDT', 'ETHUSDT'] } }));
    expect(r.ok).toBe(false);
    expect(r.problems.join(' ')).toMatch(/Market orders are only available for BTCUSDT/);
  });
  it('requires a positive limit price and prices limit orders from it', () => {
    expect(checkTicket(t({ type: 'limit', priceText: '' }), ctx()).problems.join(' ')).toMatch(/limit price/i);
    const r = checkTicket(t({ type: 'limit', priceText: '50000', sizeText: '0.002' }), ctx({ referencePrice: null }));
    expect(r.ok).toBe(true);
    expect(r.notionalUsd).toBeCloseTo(100, 6);
  });
  it('flags a symbol outside the allowlist, an over-size order and the daily cap', () => {
    expect(checkTicket(t({ symbol: 'XRPUSDT', type: 'limit', priceText: '1' }), ctx()).problems.join(' ')).toMatch(/not in your allowed symbols/);
    expect(checkTicket(t({ sizeText: '0.01' }), ctx()).problems.join(' ')).toMatch(/per-order limit/);
    expect(checkTicket(t(), ctx({ spentTodayUsd: 900 })).problems.join(' ')).toMatch(/daily limit/);
  });
  it('warns instead of guessing when usage or limits are unavailable', () => {
    const r = checkTicket(t(), ctx({ spentTodayUsd: null }));
    expect(r.ok).toBe(true);
    expect(r.warnings.join(' ')).toMatch(/daily usage/i);
    expect(checkTicket(t(), ctx({ limits: null })).warnings.join(' ')).toMatch(/limits/i);
  });
  it('has no notional when there is no price at all', () => {
    expect(checkTicket(t(), ctx({ referencePrice: null })).notionalUsd).toBeNull();
  });
});
```

- [ ] **Step 5: Run to see them fail** — `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib` → FAIL, modules not found.

- [ ] **Step 6: Implement**

```ts
// arb-monitor-ui/src/lib/api.ts
export interface ApiErrorBody {
  code?: unknown;
  message?: unknown;
  error?: unknown;
  violations?: unknown;
}

/** A failed API call with the backend's machine-readable code preserved. */
export class ApiError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly violations: string[] = [],
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

export function toApiError(status: number, body: unknown, rawText = ''): ApiError {
  const b = (body && typeof body === 'object' ? body : {}) as ApiErrorBody;
  const code =
    typeof b.code === 'string' ? b.code : status === 404 ? 'not_found' : status >= 500 ? 'server_error' : 'request_failed';
  const message =
    typeof b.message === 'string'
      ? b.message
      : typeof b.error === 'string'
        ? b.error
        : rawText.slice(0, 200) || `Request failed (HTTP ${status})`;
  const violations = Array.isArray(b.violations)
    ? b.violations.filter((v): v is string => typeof v === 'string')
    : [];
  return new ApiError(status, code, message, violations);
}

type Init = Omit<RequestInit, 'body'> & { json?: unknown; body?: BodyInit | null };

/** fetch + JSON + structured errors. Aborts are rethrown untouched. */
export async function apiFetch<T>(path: string, init: Init = {}): Promise<T> {
  const { json, headers, body, ...rest } = init;
  let res: Response;
  try {
    res = await fetch(path, {
      cache: 'no-store',
      ...rest,
      headers: {
        Accept: 'application/json',
        ...(json !== undefined ? { 'Content-Type': 'application/json' } : {}),
        ...(headers as Record<string, string> | undefined),
      },
      body: json !== undefined ? JSON.stringify(json) : body,
    });
  } catch (e) {
    if ((e as Error)?.name === 'AbortError') throw e;
    throw new ApiError(0, 'network_error', 'Could not reach the server. Check your connection and try again.');
  }
  const text = await res.text();
  let parsed: unknown = null;
  if (text) {
    try {
      parsed = JSON.parse(text);
    } catch {
      parsed = null;
    }
  }
  if (!res.ok) throw toApiError(res.status, parsed, text);
  return parsed as T;
}
```

```ts
// arb-monitor-ui/src/lib/error-messages.ts
import { ApiError } from './api';

export interface UserFacingError {
  title: string;
  detail: string;
  severity: 'error' | 'warning';
  action?: { label: string; href: string };
}

const TITLES: Record<string, string> = {
  exchange_rejected: 'Binance rejected the order',
  withdrawals_enabled: 'This key can withdraw funds',
  cannot_trade: 'This key cannot trade',
  binance_rejected: 'Binance rejected the key',
  binance_unreachable: 'Binance is unreachable',
  database_unavailable: 'Service unavailable',
  master_key_missing: 'Key storage is not configured',
  network_error: 'Network error',
  exchange_not_supported: 'Invalid order',
  symbol_required: 'Invalid order',
  symbol_invalid: 'Invalid order',
  side_invalid: 'Invalid order',
  type_invalid: 'Invalid order',
  size_invalid: 'Invalid order',
  price_invalid: 'Invalid order',
  invalid_input: 'Invalid input',
  invalid_limits: 'Invalid input',
  base_url_not_allowed: 'Invalid input',
};

/** Turns any thrown value into text a client can act on. Never leaks stack traces or unknown objects. */
export function describeError(err: unknown): UserFacingError {
  if (!(err instanceof ApiError)) {
    return { title: 'Something went wrong', detail: 'An unexpected error occurred. Please try again.', severity: 'error' };
  }
  if (err.code === 'exchange_not_connected') {
    return {
      title: 'Binance is not connected',
      detail: 'Connect your Binance API keys to trade.',
      severity: 'error',
      action: { label: 'Open Settings', href: '/settings' },
    };
  }
  if (err.code === 'order_limits_exceeded') {
    return {
      title: 'Order blocked by your limits',
      detail: err.violations.length ? err.violations.join('; ') : err.message,
      severity: 'error',
    };
  }
  if (err.code === 'exchange_unconfirmed') {
    return { title: 'Order not confirmed', detail: err.message, severity: 'warning' };
  }
  return { title: TITLES[err.code] ?? 'Request failed', detail: err.message, severity: 'error' };
}
```

```ts
// arb-monitor-ui/src/lib/order-math.ts
export interface TicketLimits {
  symbols: string[];
  maxOrderUsd: number;
  maxDailyUsd: number;
}

export interface TicketInput {
  side: 'buy' | 'sell';
  type: 'market' | 'limit';
  symbol: string;
  sizeText: string;
  priceText: string;
}

export interface TicketContext {
  limits: TicketLimits | null;
  /** Notional already accepted today, or null when unknown. */
  spentTodayUsd: number | null;
  /** Live Binance best ask (buy) / bid (sell) for the tracked symbol, or null. */
  referencePrice: number | null;
  trackedSymbol: string | null;
  connected: boolean;
}

export interface TicketCheck {
  ok: boolean;
  size: number | null;
  price: number | null;
  notionalUsd: number | null;
  problems: string[];
  warnings: string[];
}

const positive = (text: string): number | null => {
  const n = Number(text);
  return text.trim() !== '' && Number.isFinite(n) && n > 0 ? n : null;
};

const usd = (n: number) => `$${n.toFixed(2)}`;

/**
 * Advisory pre-flight mirroring the backend guardrails so the user sees problems before
 * submitting. The backend remains the authority and re-checks everything.
 */
export function checkTicket(input: TicketInput, ctx: TicketContext): TicketCheck {
  const problems: string[] = [];
  const warnings: string[] = [];

  if (!ctx.connected) problems.push('Connect Binance in Settings first.');

  const size = positive(input.sizeText);
  if (size === null) problems.push('Enter a size greater than zero.');

  let price: number | null = null;
  if (input.type === 'limit') {
    price = positive(input.priceText);
    if (price === null) problems.push('Enter a limit price greater than zero.');
  } else if (input.symbol === ctx.trackedSymbol) {
    price = ctx.referencePrice;
  } else {
    problems.push(
      ctx.trackedSymbol
        ? `Market orders are only available for ${ctx.trackedSymbol}; use a limit order for ${input.symbol}.`
        : `There is no live price for ${input.symbol}; use a limit order.`,
    );
  }

  const notionalUsd = size !== null && price !== null ? size * price : null;

  if (ctx.limits) {
    if (!ctx.limits.symbols.includes(input.symbol)) {
      problems.push(`${input.symbol} is not in your allowed symbols (${ctx.limits.symbols.join(', ')}).`);
    }
    if (notionalUsd !== null && notionalUsd > ctx.limits.maxOrderUsd) {
      problems.push(`Order value ${usd(notionalUsd)} exceeds your per-order limit of ${usd(ctx.limits.maxOrderUsd)}.`);
    }
    if (notionalUsd !== null && ctx.spentTodayUsd !== null && ctx.spentTodayUsd + notionalUsd > ctx.limits.maxDailyUsd) {
      problems.push(
        `This order would bring today's total to ${usd(ctx.spentTodayUsd + notionalUsd)}, over your daily limit of ${usd(ctx.limits.maxDailyUsd)}.`,
      );
    }
    if (ctx.spentTodayUsd === null) warnings.push("Today's daily usage is unavailable; the server will still enforce your daily limit.");
  } else {
    warnings.push('Your order limits could not be loaded; the server will still enforce them.');
  }

  if (notionalUsd === null && size !== null && input.type === 'market') {
    warnings.push('No live price available to estimate the order value.');
  }

  return { ok: problems.length === 0, size, price, notionalUsd, problems, warnings };
}
```

- [ ] **Step 7: Run to see them pass** — `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib` → all pass.

- [ ] **Step 8: Checkpoint** — `npx jest -c jest.backend.config.js` (whole suite still green) and `(cd arb-monitor-ui && npm run typecheck)`.

---

### Task 3: Backend — expose today's usage (`GET /api/settings/usage`)

**Files:**
- Modify: `src/app/settings/settings.controller.ts`, `src/app/settings/settings.controller.spec.ts`

The ticket needs "$X of $1,000 used today"; the number must come from the same ledger the guardrails use.

- [ ] **Step 1: Update the spec first** — in `settings.controller.spec.ts`: add `const db = { dailyNotionalSince: jest.fn(async (_since: Date) => 412.5) };` to `make()`, pass it as the 4th constructor argument (`new SettingsController(credentials as never, limits as never, audit as never, db as never)`), return it from `make()`, and append:

```ts
  it('reports today\'s accepted notional and the window start from the same ledger the guardrails use', async () => {
    const { c, db } = make();
    const usage = await c.usage();
    expect(usage.spentTodayUsd).toBe(412.5);
    expect(usage.windowStart).toMatch(/T00:00:00\.000Z$/);
    expect(db.dailyNotionalSince.mock.calls[0][0]).toBeInstanceOf(Date);
  });

  it('turns a missing database into 503 for usage', async () => {
    const { c, db } = make();
    db.dailyNotionalSince.mockRejectedValueOnce(new DatabaseUnavailableError());
    await expect(c.usage()).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js src/app/settings/settings.controller.spec.ts` → FAIL (`usage` missing / constructor arity).

- [ ] **Step 3: Implement** — in `settings.controller.ts` add imports `DatabaseService` (from `'../database/database.service'`, alongside `DatabaseUnavailableError`) and `dailyWindowStart` (from `'../execution/daily-window'`); add a 4th constructor parameter `private readonly db: DatabaseService,`; add:

```ts
  /** Notional accepted since the start of the current day window — the number the daily limit is checked against. */
  @Get('usage')
  async usage() {
    try {
      const windowStart = dailyWindowStart(new Date());
      const spentTodayUsd = await this.db.dailyNotionalSince(windowStart);
      return { spentTodayUsd, windowStart: windowStart.toISOString() };
    } catch (err) {
      return dbDown(err);
    }
  }
```

- [ ] **Step 4: Run to see it pass** — same command → all pass; then `npx jest -c jest.backend.config.js` (whole suite) and `npx tsc -p tsconfig.build.json --noEmit`.

---

### Task 4: Proxy layer — structured errors, real client IP, allow-list

**Files:**
- Create: `arb-monitor-ui/src/lib/backend-proxy.ts`, `backend-proxy.spec.ts`, `src/app/api/{settings,execution,trades,portfolio}/[...path]/route.ts`
- Delete: `src/app/api/{auto-trade,binance,reports,hello}`, `src/app/api/trades/{route.ts,fills,stats}`, `src/app/api/execution/{account,config,my-trades}`

- [ ] **Step 1: Write the failing test**

```ts
// arb-monitor-ui/src/lib/backend-proxy.spec.ts
import { buildForwardHeaders, buildTargetUrl, isAllowedPrefix } from './backend-proxy';

describe('buildForwardHeaders', () => {
  it('forwards the real client IP set by nginx, plus accept and content-type', () => {
    const h = buildForwardHeaders(new Headers({ 'x-real-ip': '203.0.113.9', 'content-type': 'application/json', accept: 'application/json', cookie: 'a=b', authorization: 'x' }));
    expect(h).toEqual({ 'x-real-ip': '203.0.113.9', 'content-type': 'application/json', accept: 'application/json' });
  });
  it('omits headers that are absent', () => {
    expect(buildForwardHeaders(new Headers())).toEqual({ accept: 'application/json' });
  });
});

describe('buildTargetUrl', () => {
  it('joins the backend base, /api, the encoded segments and the query string', () => {
    expect(buildTargetUrl('http://127.0.0.1:3100', ['trades', 'cancel', 'a b'], '?x=1')).toBe(
      'http://127.0.0.1:3100/api/trades/cancel/a%20b?x=1',
    );
  });
  it('tolerates a trailing slash on the base and no query', () => {
    expect(buildTargetUrl('http://h:1/', ['settings', 'exchange'], '')).toBe('http://h:1/api/settings/exchange');
  });
});

describe('isAllowedPrefix', () => {
  it.each(['settings', 'execution', 'trades', 'portfolio'])('allows %s', (p) => expect(isAllowedPrefix(p)).toBe(true));
  it.each(['risk', 'auto-trade', 'reports', '..', '', 'stream'])('rejects %p', (p) => expect(isAllowedPrefix(p)).toBe(false));
});
```

- [ ] **Step 2: Run to see it fail** — `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/backend-proxy.spec.ts` → FAIL.

- [ ] **Step 3: Implement the helper**

```ts
// arb-monitor-ui/src/lib/backend-proxy.ts
const ALLOWED = new Set(['settings', 'execution', 'trades', 'portfolio']);

export function isAllowedPrefix(prefix: string): boolean {
  return ALLOWED.has(prefix);
}

/** Only these request headers cross to the backend. `x-real-ip` is set by nginx and gives the audit log the real client. */
export function buildForwardHeaders(incoming: Headers): Record<string, string> {
  const out: Record<string, string> = { accept: incoming.get('accept') ?? 'application/json' };
  const contentType = incoming.get('content-type');
  if (contentType) out['content-type'] = contentType;
  const realIp = incoming.get('x-real-ip');
  if (realIp) out['x-real-ip'] = realIp;
  return out;
}

export function buildTargetUrl(base: string, segments: string[], search: string): string {
  return `${base.replace(/\/+$/, '')}/api/${segments.map(encodeURIComponent).join('/')}${search}`;
}

/** Server-side only. Forwards method, body and the allow-listed headers; passes status + JSON error bodies through untouched. */
export async function proxyToBackend(req: Request, prefix: string, rest: string[]): Promise<Response> {
  const segments = [prefix, ...rest];
  if (!isAllowedPrefix(segments[0])) {
    return Response.json({ code: 'not_found', message: 'Unknown route' }, { status: 404 });
  }
  const base = process.env.LATENCY_BACKEND_URL ?? 'http://localhost:3000';
  const url = new URL(req.url);
  const hasBody = req.method !== 'GET' && req.method !== 'HEAD';
  try {
    const res = await fetch(buildTargetUrl(base, segments, url.search), {
      method: req.method,
      headers: buildForwardHeaders(req.headers),
      body: hasBody ? await req.text() : undefined,
      cache: 'no-store',
      signal: req.signal,
    });
    return new Response(res.body, {
      status: res.status,
      headers: { 'content-type': res.headers.get('content-type') ?? 'application/json', 'cache-control': 'no-store' },
    });
  } catch {
    return Response.json(
      { code: 'backend_unavailable', message: 'The trading service is not reachable right now.' },
      { status: 502 },
    );
  }
}
```

- [ ] **Step 4: Create the four catch-all route files** (identical but for the prefix), e.g. `src/app/api/settings/[...path]/route.ts`:

```ts
import { proxyToBackend } from '@/lib/backend-proxy';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Ctx = { params: Promise<{ path: string[] }> };
const handle = async (req: Request, ctx: Ctx) => proxyToBackend(req, 'settings', (await ctx.params).path);

export const GET = handle;
export const POST = handle;
export const PUT = handle;
export const DELETE = handle;
```
Repeat for `execution`, `trades`, `portfolio` (change the prefix string). Leave `api/stream/[...path]` and `api/latency/[...path]` as they are.

- [ ] **Step 5: Delete the obsolete routes** listed under *Delete* above.

- [ ] **Step 6: Run to see the helper tests pass** — `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/backend-proxy.spec.ts` → pass.

- [ ] **Step 7: Checkpoint** — `(cd arb-monitor-ui && npm run typecheck)` will now report errors in components that call deleted routes; that is expected and is resolved as those components are deleted/rebuilt in Tasks 8–13. Record the count; it must reach zero by Task 13.

---

### Task 5: Data layer — resource hook, typed hooks, toasts

**Files:**
- Create: `src/lib/{resource-reducer,use-resource,toast-store}.ts`, `resource-reducer.spec.ts`, `src/hooks/{useExchangeStatus,useLimits,useUsage,useAccount,useOpenOrders,useFills,useSessionStats,useAudit}.ts`

- [ ] **Step 1: Failing test for the pure reducer**

```ts
// arb-monitor-ui/src/lib/resource-reducer.spec.ts
import { ApiError } from './api';
import { initialResource, resourceReducer } from './resource-reducer';

const err = new ApiError(503, 'database_unavailable', 'down');

describe('resourceReducer', () => {
  it('starts loading with no data', () => {
    expect(initialResource<number>()).toEqual({ data: null, error: null, loading: true, updatedAt: null });
  });
  it('stores data and clears any error on success', () => {
    const s = resourceReducer(initialResource<number>(), { type: 'success', data: 5, at: 100 });
    expect(s).toEqual({ data: 5, error: null, loading: false, updatedAt: 100 });
  });
  it('keeps the last good data (stale) when a refresh fails, and exposes the error', () => {
    const ok = resourceReducer(initialResource<number>(), { type: 'success', data: 5, at: 100 });
    const failed = resourceReducer(ok, { type: 'failure', error: err });
    expect(failed).toMatchObject({ data: 5, error: err, loading: false, updatedAt: 100 });
  });
  it('a later success clears the error', () => {
    const failed = resourceReducer(initialResource<number>(), { type: 'failure', error: err });
    expect(resourceReducer(failed, { type: 'success', data: 1, at: 2 }).error).toBeNull();
  });
});
```

- [ ] **Step 2: Implement reducer, hook, store** (run the test first to see it fail)

```ts
// arb-monitor-ui/src/lib/resource-reducer.ts
import type { ApiError } from './api';

export interface ResourceState<T> {
  data: T | null;
  error: ApiError | null;
  loading: boolean;
  updatedAt: number | null;
}

export type ResourceEvent<T> = { type: 'success'; data: T; at: number } | { type: 'failure'; error: ApiError };

export const initialResource = <T>(): ResourceState<T> => ({ data: null, error: null, loading: true, updatedAt: null });

export function resourceReducer<T>(state: ResourceState<T>, event: ResourceEvent<T>): ResourceState<T> {
  if (event.type === 'success') return { data: event.data, error: null, loading: false, updatedAt: event.at };
  return { ...state, error: event.error, loading: false };
}
```

```ts
// arb-monitor-ui/src/lib/use-resource.ts
'use client';

import { useCallback, useEffect, useReducer, useRef } from 'react';
import { ApiError } from './api';
import { initialResource, resourceReducer, ResourceState } from './resource-reducer';

export interface Resource<T> extends ResourceState<T> {
  refresh: () => Promise<void>;
}

/** Loads on mount and every `intervalMs`; keeps the last good data when a refresh fails. */
export function useResource<T>(
  load: (signal: AbortSignal) => Promise<T>,
  opts: { intervalMs?: number; enabled?: boolean } = {},
): Resource<T> {
  const { intervalMs, enabled = true } = opts;
  const [state, dispatch] = useReducer(resourceReducer<T>, undefined, initialResource<T>);
  const loadRef = useRef(load);
  loadRef.current = load;
  const controller = useRef<AbortController | null>(null);

  const refresh = useCallback(async () => {
    controller.current?.abort();
    const c = new AbortController();
    controller.current = c;
    try {
      const data = await loadRef.current(c.signal);
      if (!c.signal.aborted) dispatch({ type: 'success', data, at: Date.now() });
    } catch (e) {
      if (c.signal.aborted || (e as Error)?.name === 'AbortError') return;
      dispatch({ type: 'failure', error: e instanceof ApiError ? e : new ApiError(0, 'network_error', 'Could not reach the server.') });
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;
    void refresh();
    const id = intervalMs ? setInterval(() => void refresh(), intervalMs) : null;
    return () => {
      if (id) clearInterval(id);
      controller.current?.abort();
    };
  }, [enabled, intervalMs, refresh]);

  return { ...state, refresh };
}
```

```ts
// arb-monitor-ui/src/lib/toast-store.ts
import { useSyncExternalStore } from 'react';

export type ToastKind = 'success' | 'error' | 'warning' | 'info';
export interface Toast { id: number; kind: ToastKind; title: string; detail?: string }

let toasts: Toast[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
const emit = () => listeners.forEach((l) => l());

export function pushToast(t: Omit<Toast, 'id'>, ttlMs = 6000): number {
  const id = nextId++;
  toasts = [...toasts, { ...t, id }].slice(-4);
  emit();
  if (ttlMs > 0) setTimeout(() => dismissToast(id), ttlMs);
  return id;
}
export function dismissToast(id: number): void {
  toasts = toasts.filter((t) => t.id !== id);
  emit();
}
export function useToasts(): Toast[] {
  return useSyncExternalStore(
    (l) => { listeners.add(l); return () => listeners.delete(l); },
    () => toasts,
    () => [],
  );
}
```

- [ ] **Step 3: Typed hooks** — each is a few lines over `useResource` + `apiFetch`; create exactly these (types mirror the backend responses documented in `CLAUDE.md`):

```ts
// src/hooks/useExchangeStatus.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';

export interface ExchangeStatus {
  exchange: 'binance';
  connected: boolean;
  keyHint: string | null;
  verifiedAt: string | null;
  permissions: { spotTrading: boolean; withdrawalsEnabled: boolean; ipRestricted: boolean } | null;
  ready: { database: boolean; masterKey: boolean };
  warning?: string;
}
export const useExchangeStatus = () =>
  useResource<ExchangeStatus>((signal) => apiFetch('/api/settings/exchange', { signal }), { intervalMs: 15_000 });
```
```ts
// src/hooks/useLimits.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface OrderLimits { symbols: string[]; maxOrderUsd: number; maxDailyUsd: number }
export const useLimits = () => useResource<OrderLimits>((signal) => apiFetch('/api/settings/limits', { signal }));
```
```ts
// src/hooks/useUsage.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface Usage { spentTodayUsd: number; windowStart: string }
export const useUsage = () => useResource<Usage>((signal) => apiFetch('/api/settings/usage', { signal }), { intervalMs: 10_000 });
```
```ts
// src/hooks/useAccount.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface PortfolioSummary {
  totalValue: number;
  byExchange: Array<{
    exchange: string;
    balances: Record<string, { asset: string; free: number; locked: number; total: number }>;
    estimatedValue: number;
    unvaluedAssets?: string[];
    updatedAt: string;
  }>;
}
export const useAccount = (enabled = true) =>
  useResource<PortfolioSummary>((signal) => apiFetch('/api/portfolio/summary', { signal }), { intervalMs: 15_000, enabled });
```
```ts
// src/hooks/useOpenOrders.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface OpenOrder {
  id: string; symbol?: string; side: 'buy' | 'sell'; type: 'market' | 'limit';
  size: number; price?: number; filledSize: number; status: string; createdAt: string;
}
export const useOpenOrders = (enabled = true) =>
  useResource<OpenOrder[]>((signal) => apiFetch('/api/trades/orders', { signal }), { intervalMs: 5_000, enabled });
```
```ts
// src/hooks/useFills.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface Fill {
  id: string; orderId: string; exchange: string; side: 'buy' | 'sell';
  price: number; size: number; fee: number; feeAsset?: string; symbol?: string; timestamp: string;
}
export const useFills = () => useResource<Fill[]>((signal) => apiFetch('/api/trades/fills', { signal }), { intervalMs: 8_000 });
```
```ts
// src/hooks/useSessionStats.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface SessionStats {
  startedAt: string | null; ordersPlaced: number; ordersFilled: number;
  ordersCancelled: number; ordersFailed: number; pnl: number; dailyPnl: number;
}
export const useSessionStats = () => useResource<SessionStats>((signal) => apiFetch('/api/trades/stats', { signal }), { intervalMs: 15_000 });
```
```ts
// src/hooks/useAudit.ts
'use client';
import { apiFetch } from '../lib/api';
import { useResource } from '../lib/use-resource';
export interface AuditEntry { id: number; at: string; ip: string | null; action: string; outcome: 'ok' | 'rejected' | 'error'; detail: Record<string, unknown> }
export const useAudit = () => useResource<AuditEntry[]>((signal) => apiFetch('/api/settings/audit', { signal }));
```
Also create `src/hooks/useMyTrades.ts` the same way for `/api/execution/my-trades?limit=30` returning `Array<{ id: string; orderId: string; price: number; qty: number; quoteQty: number; commission: number; commissionAsset: string; side: 'buy' | 'sell'; time: string }>`.

- [ ] **Step 4: Run** — `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib` → all pass.

- [ ] **Step 5: Checkpoint** — files compile in isolation: `(cd arb-monitor-ui && npm run typecheck) 2>&1 | grep -E "src/(lib|hooks)/(api|error-messages|order-math|resource|use-resource|toast|use(Exchange|Limits|Usage|Account|OpenOrders|Fills|Session|Audit|MyTrades))"` → no output (errors elsewhere are expected until Task 13).

---

### Task 6: Design system — tokens, base styles, primitives (visual, by contract)

**Files:**
- Rewrite: `src/app/global.css`, `src/components/ui.module.css` (kept only until Task 13 for components not yet migrated)
- Create: `src/components/ui/{icons.ts,Panel.tsx,Button.tsx,Field.tsx,Badge.tsx,Dialog.tsx,Kpi.tsx,EmptyState.tsx,Toaster.tsx,ui.module.css}`
- Create: `src/lib/no-emoji.spec.ts`
- Modify: `src/app/layout.tsx`

**Invoke the `frontend-design` skill before writing the CSS/TSX.** Constraints it must respect: the tokens below, "sober institutional terminal", no emoji, no gradients/glow/backdrop blur, tabular mono numerals.

- [ ] **Step 1: Write the emoji guard first** (it fails now: 29 occurrences exist, which is the point)

```ts
// arb-monitor-ui/src/lib/no-emoji.spec.ts
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';

// Pictographs, arrows, miscellaneous symbols and dingbats, plus the emoji variation selector.
const BANNED = /[\u{1F000}-\u{1FAFF}\u{2190}-\u{21FF}\u{2300}-\u{23FF}\u{2600}-\u{27BF}\u{2B00}-\u{2BFF}\u{FE0F}]/u;

function walk(dir: string, out: string[] = []): string[] {
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (/\.(tsx?|css)$/.test(name) && !name.endsWith('.spec.ts')) out.push(p);
  }
  return out;
}

describe('UI source has no emoji, arrows or pictograph symbols (icons only)', () => {
  const root = join(__dirname, '..');
  it('contains none', () => {
    const offenders = walk(root).flatMap((file) =>
      readFileSync(file, 'utf8')
        .split('\n')
        .flatMap((line, i) => (BANNED.test(line) ? [`${file.replace(root, 'src')}:${i + 1}: ${line.trim().slice(0, 80)}`] : [])),
    );
    expect(offenders).toEqual([]);
  });
});
```
The guard's `testMatch` already covers `arb-monitor-ui/src/lib/**`. It must be **red** at this point and turn **green only in Task 13**. Run it now and record the offender list (`npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/no-emoji.spec.ts`).

- [ ] **Step 2: Fonts** — in `layout.tsx` add `import '@fontsource-variable/inter'; import '@fontsource-variable/jetbrains-mono';` (self-hosted; no runtime Google request). Remove the `@import url(...googleapis...)` line from `global.css`.

- [ ] **Step 3: Write `global.css`** with exactly these tokens (the source of truth for the look), then the reset, `body`, focus ring, scrollbar, `prefers-reduced-motion`, and the app-shell grid (Task 7 adds its module CSS):

```css
:root {
  /* Surfaces */
  --bg-app: #0b0e13;
  --bg-surface: #11151c;
  --bg-raised: #161b24;
  --bg-input: #0d1118;
  --border: #232a36;
  --border-subtle: #1b212b;
  --border-strong: #2f3846;

  /* Text */
  --text-primary: #e6e9ef;
  --text-secondary: #a3adbd;
  --text-tertiary: #6f7a8c;
  --text-disabled: #4a5363;

  /* Accent (focus, active nav, primary action) */
  --accent: #5b9dff;
  --accent-hover: #7bb0ff;
  --accent-dim: rgba(91, 157, 255, 0.12);

  /* Semantic: green/red ONLY for buy/sell and gain/loss; amber ONLY for warnings */
  --buy: #2ebd85;
  --buy-dim: rgba(46, 189, 133, 0.12);
  --sell: #f0616d;
  --sell-dim: rgba(240, 97, 109, 0.12);
  --warn: #e3a43a;
  --warn-dim: rgba(227, 164, 58, 0.12);

  /* Exchange markers (small squares only) */
  --ex-binance: #f0b90b;
  --ex-okx: #e6e9ef;
  --ex-kucoin: #23af91;
  --ex-mexc: #2c7be5;

  /* Type */
  --font-ui: 'Inter Variable', Inter, system-ui, -apple-system, 'Segoe UI', sans-serif;
  --font-num: 'JetBrains Mono Variable', 'JetBrains Mono', ui-monospace, Consolas, monospace;

  /* Shape and layout */
  --radius-panel: 6px;
  --radius-control: 4px;
  --sidebar-w: 232px;
  --sidebar-w-rail: 60px;
  --topbar-h: 48px;
  --row-h: 36px;
  --shadow-dialog: 0 12px 32px rgba(0, 0, 0, 0.5);
  --t-fast: 120ms;
}
```
Rules: `body { font: 13px/1.5 var(--font-ui); background: var(--bg-app); color: var(--text-primary); }`; every numeric cell/KPI uses `font-family: var(--font-num); font-variant-numeric: tabular-nums; text-align: right`; `:focus-visible { outline: 2px solid var(--accent); outline-offset: 2px; }`; `@media (prefers-reduced-motion: reduce) { * { transition: none !important; animation: none !important; } }`. **Forbidden anywhere in CSS:** `gradient`, `backdrop-filter`, `box-shadow` other than `--shadow-dialog`, `Orbitron`, the old brand yellow as a UI colour, `animation: pulse*`.

- [ ] **Step 4: Icons** — `src/components/ui/icons.ts` is the single import surface for icons (so swapping the set is one file):

```ts
export {
  LayoutDashboard, CandlestickChart, ArrowLeftRight, Wallet, Activity, Settings,
  KeyRound, ShieldCheck, ShieldAlert, TriangleAlert, CircleCheck, CircleX, Info,
  LoaderCircle, ArrowRight, ArrowUpRight, ArrowDownRight, X, Menu, RefreshCw,
  Trash2, Unplug, Lock, Plug, ExternalLink, Clock, Check,
} from 'lucide-react';
```
If a name is not exported by the installed version, `tsc` fails; pick the closest current name and update only this file.

- [ ] **Step 5: Primitives** — implement these components with CSS Modules in `ui/ui.module.css`, each with the listed contract:
  - `Panel({ title, actions?, footer?, children })` — 1 px `--border`, `--bg-surface`, 6 px radius, header 40 px with 13 px/600 title and right-aligned actions, optional muted footer note.
  - `Button({ variant: 'primary'|'secondary'|'danger'|'ghost', size?: 'sm'|'md', icon?, loading?, ...button props })` — `loading` shows `LoaderCircle` and disables; `primary` = `--accent` fill with dark text; `danger` = `--sell` outline→fill on hover. Min hit target 32 px.
  - `Field({ label, hint?, error?, children })` + `Input`/`Select` styles — `--bg-input`, 1 px `--border`, focus = accent ring; `error` text uses `--sell`; labels 12 px `--text-secondary`.
  - `Badge({ tone: 'neutral'|'buy'|'sell'|'warn'|'accent', icon?, children })` and `StatusDot({ tone })` (8 px, **no glow, no pulse**) always paired with a text label.
  - `Dialog({ open, title, onClose, children, footer })` — modal with focus trap, `Escape` and backdrop-click to close, `aria-modal`, returns focus to the opener, `--shadow-dialog`.
  - `Kpi({ label, value, sub?, tone? })` — label 12 px muted, value 22 px mono tabular, sub 12 px muted; tone colours the value only for gain/loss.
  - `EmptyState({ icon, title, detail, action? })` and `InlineAlert({ severity, title, detail, action? })` (uses `describeError` output).
  - `Toaster()` — fixed bottom-right stack of `useToasts()`; each toast has an icon, title, optional detail, a dismiss `X`, `role="status"`.
  Mount `<Toaster />` in `layout.tsx`.

- [ ] **Step 6: Acceptance** — `(cd arb-monitor-ui && npm run typecheck)` reports no errors **inside `src/components/ui/`**; `grep -rnE "gradient|backdrop-filter|Orbitron|pulse" arb-monitor-ui/src/app/global.css arb-monitor-ui/src/components/ui` returns nothing.

---

### Task 7: App shell — one sidebar, one top bar (visual, by contract)

**Files:**
- Create: `src/components/shell/{AppShell.tsx,AppShell.module.css,nav.ts,TopBar.tsx}`
- Modify: `src/app/layout.tsx`

- [ ] **Step 1: `nav.ts`** — the single source for navigation:

```ts
import { Activity, ArrowLeftRight, CandlestickChart, LayoutDashboard, Settings, Wallet } from '../ui/icons';

export const NAV = [
  { href: '/', label: 'Overview', icon: LayoutDashboard },
  { href: '/market', label: 'Market', icon: CandlestickChart },
  { href: '/trade', label: 'Trade', icon: ArrowLeftRight },
  { href: '/account', label: 'Account', icon: Wallet },
  { href: '/system', label: 'System', icon: Activity },
  { href: '/settings', label: 'Settings', icon: Settings },
] as const;

export const isActive = (pathname: string, href: string) => (href === '/' ? pathname === '/' : pathname.startsWith(href));
```
Add a tiny pure spec `nav.spec.ts` in `src/lib/`? Not needed; `isActive` is trivial. Instead assert in Task 14 that exactly one nav item is `aria-current="page"` per route.

- [ ] **Step 2: `AppShell`** — CSS grid: fixed 232 px sidebar (brand mark = `Activity` icon + wordmark `ARBITARY`; below 900 px collapses to a 60 px icon rail with accessible labels via `aria-label`/`title`), top bar 48 px, scrolling main with 24 px padding and `max-width: 1440px`. Active item: `--accent-dim` background, 2 px left accent bar, `aria-current="page"`. Uses `usePathname()` + `Link`. Starts `useMarketStream()` **once** here so every page has live data. Sidebar footer: connection state text (`Live` / `Reconnecting` / `Offline`) with `StatusDot`, and UTC clock (1 Hz, own component).

- [ ] **Step 3: `TopBar`** (right side): (a) feed chip — `StatusDot` + "Binance feed: live | reconnecting | down" (+ "REST fallback" when `feed.usingRestFallback`); (b) **key chip** from `useExchangeStatus()`: connected → `KeyRound` + `…{keyHint}` + "Verified {relative time}" (`Badge tone="neutral"`); not connected → `TriangleAlert` + "Binance not connected" as a link to `/settings` (`Badge tone="warn"`); `ready.masterKey === false` or `ready.database === false` → "Key storage unavailable". The chip is how the client notices if someone swapped his key.

- [ ] **Step 4: `layout.tsx`** — wraps `{children}` in `<AppShell>`; metadata title `Arbitary — Binance trading terminal`; no emoji.

- [ ] **Step 5: Acceptance** — every route renders inside the shell; no page defines its own sidebar; `grep -rn "sidebar" arb-monitor-ui/src/app --include=*.tsx` shows no inline sidebar markup.

---

### Task 8: Settings page (visual + safety-critical behaviour)

**Files:**
- Create: `src/app/settings/page.tsx`, `src/components/settings/{ExchangeConnection,OrderLimits,RecentChanges}.tsx` (+ module CSS)

**Page layout:** stacked panels, `max-width: 760px`. Title "Settings".

**`ExchangeConnection` panel — "Binance connection"**
- Status header: connected → `Badge tone="buy"` "Connected" + key hint `…a1b2` + "Verified {date}" + permission checklist rows with icons: `Spot trading` (CircleCheck), `Withdrawals disabled` (CircleCheck; if enabled it could not have been stored), `IP restriction` (CircleCheck if true; `TriangleAlert` "Not restricted — restrict this key to this server's IP address in Binance" if false). Not connected → `Badge tone="warn"` "Not connected".
- If `ready.masterKey === false`: `InlineAlert severity="error"` "The server has no encryption key configured, so keys cannot be stored. Contact your administrator." and the form is disabled. If `ready.database === false`: "The database is unavailable; keys cannot be stored." form disabled.
- Form (shown when not connected, or when the user clicks "Replace key"): `API key` (text, `autoComplete="off"`, `spellCheck={false}`), `API secret` (`type="password"`, `autoComplete="new-password"`), primary button **"Validate and connect"**. On submit: `PUT /api/settings/exchange {apiKey, apiSecret}` via `apiFetch`; button `loading`; **clear both inputs from state immediately after the request settles (success or failure)**; never write them to storage, logs, URLs or toasts. Success → success toast "Binance connected" + refresh status + show `warning` if present. Failure → `InlineAlert` from `describeError` (e.g. `withdrawals_enabled` text tells the user to disable withdrawals on the key).
- Guidance block (always visible, muted): "Create a Binance API key with **Enable Spot & Margin Trading** only. Leave **Enable Withdrawals** off — keys that can withdraw are rejected. Restrict the key to this server's IP address. Your secret is encrypted before it is stored and is never shown again."
- "Disconnect" (`danger`, `Unplug` icon) opens a confirm `Dialog`: "Disconnect Binance? Orders will stop immediately. You can reconnect with the same or a different key." → `DELETE /api/settings/exchange`.
- There is **no** base-URL, testnet, paper-trading or exchange-picker control anywhere.

**`OrderLimits` panel — "Order limits"**
- Fields: `Allowed symbols` (comma-separated, normalised to upper case on blur, helper "USDT pairs only, e.g. BTCUSDT"), `Max per order (USD)`, `Max per day (USD)`; shows live usage "Used today: $X of $Y" from `useUsage()`; `Save limits` button → `PUT /api/settings/limits`. Client-side validation mirrors the backend rules (positive numbers, order ≤ daily, ≤ 20 symbols, `^[A-Z0-9]{2,15}USDT$`); server errors shown via `describeError`.
- **Required honesty note (exact copy):** "These limits protect against mistakes. This dashboard has no login, so they do not stop a malicious visitor."

**`RecentChanges` panel** — `useAudit()` table: time, action (human label: `settings.exchange.connect` → "Binance key connected", `...disconnect` → "Binance disconnected", `settings.limits.update` → "Limits changed"), outcome `Badge`, masked IP. Empty state "No changes recorded yet."

- [ ] **Step 1: Acceptance (screenshots in Task 14 + these checks)** — (a) no input value is ever rendered into the DOM after submit (secret field empty); (b) `grep -rniE "testnet|baseUrl|paper|simulat" arb-monitor-ui/src/components/settings arb-monitor-ui/src/app/settings` → no matches; (c) form is disabled with the right message for each `ready` combination.

---

### Task 9: Trade page — the guarded order flow (visual + state machine)

**Files:**
- Create: `src/app/trade/page.tsx` (rewrite), `src/components/trade/{OrderTicket,ReviewDialog,OrderResult,OpenOrders,Fills}.tsx` (+ module CSS), `src/lib/ticket-flow.ts` + `ticket-flow.spec.ts`

**Layout:** two columns (ticket 380 px | right column fluid). Right: "Open orders" panel above "Recent fills" panel.

- [ ] **Step 1: Failing test for the ticket state machine** (pure; the component just renders it)

```ts
// arb-monitor-ui/src/lib/ticket-flow.spec.ts
import { ApiError } from './api';
import { flowReducer, initialFlow } from './ticket-flow';

const order = { id: 'ord_1', status: 'filled', filledSize: 0.002, avgFillPrice: 60250, symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002 };

describe('ticket flow', () => {
  it('starts idle', () => expect(initialFlow.step).toBe('idle'));

  it('opens the review step only from idle', () => {
    expect(flowReducer(initialFlow, { type: 'review' }).step).toBe('review');
    const submitting = flowReducer(flowReducer(initialFlow, { type: 'review' }), { type: 'confirm' });
    expect(flowReducer(submitting, { type: 'review' }).step).toBe('submitting');
  });

  it('confirm is only possible from review (no accidental double submit)', () => {
    expect(flowReducer(initialFlow, { type: 'confirm' }).step).toBe('idle');
    const review = flowReducer(initialFlow, { type: 'review' });
    const submitting = flowReducer(review, { type: 'confirm' });
    expect(submitting.step).toBe('submitting');
    expect(flowReducer(submitting, { type: 'confirm' })).toBe(submitting);
  });

  it('cancel returns from review to idle but is ignored while submitting', () => {
    const review = flowReducer(initialFlow, { type: 'review' });
    expect(flowReducer(review, { type: 'cancel' }).step).toBe('idle');
    const submitting = flowReducer(review, { type: 'confirm' });
    expect(flowReducer(submitting, { type: 'cancel' }).step).toBe('submitting');
  });

  it('shows ONLY what Binance returned on success', () => {
    const submitting = flowReducer(flowReducer(initialFlow, { type: 'review' }), { type: 'confirm' });
    const done = flowReducer(submitting, { type: 'succeeded', order });
    expect(done).toMatchObject({ step: 'result', order, error: null });
  });

  it('keeps the error and no order on failure', () => {
    const submitting = flowReducer(flowReducer(initialFlow, { type: 'review' }), { type: 'confirm' });
    const err = new ApiError(409, 'exchange_not_connected', 'Connect Binance');
    const failed = flowReducer(submitting, { type: 'failed', error: err });
    expect(failed).toMatchObject({ step: 'result', order: null, error: err });
  });

  it('reset clears everything', () => {
    const done = flowReducer(flowReducer(flowReducer(initialFlow, { type: 'review' }), { type: 'confirm' }), { type: 'succeeded', order });
    expect(flowReducer(done, { type: 'reset' })).toEqual(initialFlow);
  });
});
```

- [ ] **Step 2: Implement**

```ts
// arb-monitor-ui/src/lib/ticket-flow.ts
import type { ApiError } from './api';

export interface PlacedOrder {
  id: string; status: string; filledSize: number; avgFillPrice?: number;
  symbol?: string; side: 'buy' | 'sell'; type: 'market' | 'limit'; size: number;
}

export interface FlowState {
  step: 'idle' | 'review' | 'submitting' | 'result';
  order: PlacedOrder | null;
  error: ApiError | null;
}

export type FlowEvent =
  | { type: 'review' }
  | { type: 'cancel' }
  | { type: 'confirm' }
  | { type: 'succeeded'; order: PlacedOrder }
  | { type: 'failed'; error: ApiError }
  | { type: 'reset' };

export const initialFlow: FlowState = { step: 'idle', order: null, error: null };

/** idle → review → submitting → result. The result only ever holds what the server answered. */
export function flowReducer(state: FlowState, event: FlowEvent): FlowState {
  switch (event.type) {
    case 'review':
      return state.step === 'idle' ? { step: 'review', order: null, error: null } : state;
    case 'cancel':
      return state.step === 'review' ? initialFlow : state;
    case 'confirm':
      return state.step === 'review' ? { step: 'submitting', order: null, error: null } : state;
    case 'succeeded':
      return state.step === 'submitting' ? { step: 'result', order: event.order, error: null } : state;
    case 'failed':
      return state.step === 'submitting' ? { step: 'result', order: null, error: event.error } : state;
    case 'reset':
      return initialFlow;
  }
}
```

- [ ] **Step 3: Run** — `npx jest -c jest.backend.config.js arb-monitor-ui/src/lib/ticket-flow.spec.ts` → fail first (module missing), then pass.

- [ ] **Step 4: `OrderTicket` (visual contract)**
  - Header: "Order ticket" + `Badge tone="warn"` "Real order — Binance".
  - Fields: **Symbol** (`Select` from `useLimits().data.symbols`, default = tracked symbol `arbBaseSymbol` with the slash removed, else the first allowed); **Side** (segmented Buy/Sell; Buy = `--buy`, Sell = `--sell`); **Type** (segmented Market/Limit); **Size** (base units, mono input); **Limit price** (only when Limit).
  - Below the inputs, an **estimate block**: "Estimated value" (`checkTicket().notionalUsd`), "This order limit" ($X of $maxOrderUsd), "Used today" ($spent of $maxDaily from `useUsage`), live reference price ("Binance best ask/bid") with its age.
  - `checkTicket()` problems render as `InlineAlert` list; **warnings as muted notes**. The primary button **"Review order"** is disabled unless `ok`.
  - Not connected (`!useExchangeStatus().data?.connected`): the whole ticket is disabled and an `EmptyState` replaces it: "Connect Binance to trade" with the "Open Settings" action.
  - **There is no exchange selector, no "fastest venue" toggle, no dual-leg, no auto-trade anywhere.**
- [ ] **Step 5: `ReviewDialog` (exact copy)** — title "Review real order"; summary rows: Symbol, Side, Type, Size, Limit price (if limit), Estimated value; a bordered notice with `TriangleAlert`: "This is a real order on Binance. It will use your Binance account balance and cannot be undone." Footer: `Cancel` (secondary) and **"Place real order"** (primary; shows `loading` while `submitting`; disabled unless `step === 'review'`). Escape/backdrop close only in `review`, never while `submitting`.
- [ ] **Step 6: Placing the order** — `POST /api/trades/place` with `{ exchange: 'binance', symbol, side, type, size, price? }` (price only for limit). On success dispatch `succeeded` with the **response body only**; on error dispatch `failed` with the `ApiError`, `pushToast` for warnings/errors, then refresh `useOpenOrders`, `useFills`, `useUsage`, `useAccount`.
- [ ] **Step 7: `OrderResult`** — success: `CircleCheck` + "Order accepted by Binance", rows: Order ID, Status (`Badge`), Filled `{filledSize} / {size}`, Average price (or "not filled yet"); failure: `InlineAlert` from `describeError` — for `exchange_unconfirmed` a prominent **warning** that says to check Binance open orders and trade history **before retrying**, and the "Place another order" button is replaced by "I have checked Binance" to avoid blind retries. Button "New order" → `reset`.
- [ ] **Step 8: `OpenOrders`** (columns: Time, Symbol, Side, Type, Size, Price, Filled, Status, action `Cancel` icon button with confirm → `POST /api/trades/cancel/{id}`); **no client-side order store** — the table renders `useOpenOrders().data` only, de-duplicated by id by construction. `Fills` (columns: Time, Symbol, Side, Price, Size, Fee) renders `useFills().data` newest first. Not-connected → `EmptyState` with the Settings action; loading → skeleton rows (no spinner glyphs).

- [ ] **Step 9: Acceptance** — (a) with Binance disconnected the ticket is disabled and no network call to `/api/trades/place` is possible from the UI; (b) `grep -rniE "okx|kucoin|mexc|dual|auto-?trade|latency rank|fastest" arb-monitor-ui/src/components/trade arb-monitor-ui/src/app/trade` → no matches; (c) the only code path that calls `/api/trades/place` is the dialog's confirm handler.

---

### Task 10: Account page (visual, by contract)

**Files:** `src/app/account/page.tsx`, `src/components/account/{Balances,ExchangeTrades}.tsx`

- Header KPIs: **Account value** (`portfolio.totalValue`, USD, mono), **Assets** (count), **Unvalued** (count of `unvaluedAssets`, tooltip "No USDT market price — not included in the total").
- `Balances` table: Asset, Free, Locked, Total, Value (USD). Value is **"no USDT market"** (muted, never `$0`) for assets in `unvaluedAssets`. Sorted by value desc; dust (<$0.01 and valued) collapsed behind "Show small balances".
- `ExchangeTrades` ("Binance trade history", `useMyTrades`): Time, Order, Side, Price, Quantity, Value (quoteQty), Fee (+asset). Empty: "No trades on this account yet."
- Not connected → `EmptyState` "Connect Binance to see your account" with the Settings action. Refresh button (`RefreshCw`) and "Updated {n}s ago".
- Acceptance: no hard-coded asset names (BTC/USDT) in the component code; `grep -n "USDT\|BTC" arb-monitor-ui/src/components/account` returns nothing except type-safe string constants for the unvalued label.

---

### Task 11: Market page and Overview (visual, by contract; keep the real logic)

**Files:** `src/app/market/page.tsx`, `src/app/page.tsx` (rewrite), `src/components/market/{QuotesMatrix,ArbOpportunities,BestRoute}.tsx`, `src/components/ui/Kpi` usage

- **Move** `QuotesMatrix.tsx` and `ArbOpportunities.tsx` into `components/market/` **keeping their data logic unchanged** (`useDashboardState`, the stale cut-off, best bid/ask, net maths) and restyle: header row 36 px, numbers right-aligned mono, exchange marker = 8 px square, the star best marker becomes `Badge tone="accent"` with the text "Best bid" / "Best ask" (both are informational, so neither uses the buy/sell colours). The route-cell arrow becomes an `ArrowRight` icon. Remove the `pillPulse` animation.
- `ArbOpportunities` gets a top `InlineAlert severity="info"`: "Spreads are informational. Orders can only be placed on Binance, so cross-exchange arbitrage cannot be executed from this dashboard." (exact copy.)
- `BestRoute` card: best opportunity (route with `ArrowRight`, net %, net $/unit, data age) or "No net edge right now".
- **Overview** (`/`): KPI row of exactly four real KPIs — **Best net spread** (`opportunities[0].netPct`, tone buy/sell by sign, sub = route), **Live venues** (`fresh quotes / 4`), **Account value** (`useAccount`; "Not connected" when not connected, sub = "{n} assets, {m} unvalued"), **Binance latency** (Binance quote `rttMs`, "—" when null). Below: `BestRoute` + top-5 opportunities + `QuotesMatrix`. **Nothing else.** There is no PnL, win-rate, "active positions" or "open orders" KPI (their old sources were fiction).
- Acceptance: the Overview KPI count is 4 and each KPI's source is one of `useDashboardState`, `useAccount`; `grep -rniE "pnl|winRate|positions" arb-monitor-ui/src/app/page.tsx` → no matches.

---

### Task 12: System page (visual, by contract)

**Files:** `src/app/system/page.tsx`, `src/components/system/{LatencyCard,SummaryTable}.tsx` (moved from `components/`, logic kept), `src/components/ui/…`

- Header: "System" + feed status line (`feed.status`, `usingRestFallback`, last event age). Four `LatencyCard`s (one per venue: label with marker, status badge healthy/degraded/down, current RTT, p50/p95 from `latencySummary`, `Sparkline` of `latencyHistory`); below, `SummaryTable`. Restyle only; keep the data wiring; replace any symbol glyphs with icons; `Sparkline` stroke uses `--accent`, down segments `--sell`.
- Acceptance: all numbers come from `useDashboardState`; no hard-coded latency values.

---

### Task 13: Delete the fiction, finish the migration, go green

**Files:** see *Delete* in the file map.

- [ ] **Step 1: Delete** the obsolete pages (`src/app/{risk,analytics,dashboard,system/settings}`), components (list in the file map), `src/lib/trading-store.ts`, `src/hooks/{useTrading,useLiveLatencyRanks}.ts`, and every `*.module.css` that no remaining component imports. Keep `ErrorBoundary` only if a new page uses it; otherwise delete it too.
- [ ] **Step 2: Remove the old shared stylesheet** `src/components/ui.module.css` once nothing imports it (`grep -rn "ui.module.css" arb-monitor-ui/src` must return nothing).
- [ ] **Step 3: Gates** (all must pass):
  - `(cd arb-monitor-ui && npm run typecheck)` → no output.
  - `npx jest -c jest.backend.config.js` → whole suite green **including `no-emoji.spec.ts`** (it was red since Task 6).
  - `cd arb-monitor-ui && npx next build` → compiles; routes listed: `/`, `/market`, `/trade`, `/account`, `/system`, `/settings` and the `/api/*` dynamic routes only.
  - `grep -rnE "trading-store|useTrading|DualLeg|AutoTrade|RiskPanel|PnLDashboard|testnet" arb-monitor-ui/src` → no matches.

---

### Task 14: Visual verification with a fixture backend and screenshots

**Files:** Create `arb-monitor-ui/dev/fixture-backend.mjs`. Uses the Playwright MCP tools (load them with `ToolSearch` first).

The fixture is a **development-only** HTTP server so every UI state can be seen without real keys. It must start with an unmistakable banner, add `x-fixture: true` to every response, live outside `src/`, and is never built or deployed. It **never** talks to Binance and never places anything.

- [ ] **Step 1: Write the fixture** — Node `http` server on `3997`. `FIXTURE_STATE=disconnected|connected` (default `connected`). `/api/stream/*` and `/api/latency/*` are piped to the real local backend on `127.0.0.1:3999` (real market data). Canned JSON for: `GET /api/settings/exchange` (connected: `{exchange:'binance',connected:true,keyHint:'a1b2',verifiedAt:<iso>,permissions:{spotTrading:true,withdrawalsEnabled:false,ipRestricted:true},ready:{database:true,masterKey:true}}`; disconnected: `connected:false,keyHint:null,...`), `GET /api/settings/limits` (`{symbols:['BTCUSDT','ETHUSDT'],maxOrderUsd:250,maxDailyUsd:1000}`), `GET /api/settings/usage`, `GET /api/settings/audit`, `GET /api/portfolio/summary` (a few balances incl. one unvalued asset), `GET /api/trades/{orders,fills,stats}`, `GET /api/execution/my-trades`, `PUT/DELETE /api/settings/exchange`, `PUT /api/settings/limits`, and `POST /api/trades/place` returning a canned accepted order **plus** variants driven by the order size: `size >= 1` → 422 `order_limits_exceeded` with violations, `size == 0.123` → 502 `exchange_unconfirmed`, `size == 0.321` → 409 `exchange_not_connected`.
- [ ] **Step 2: Start the stack** (all local, no keys): the real backend (`PORT=3999 HOST=127.0.0.1 SSE_PORT=3998 DATABASE_URL=postgres://x:x@127.0.0.1:1/none ARB_MASTER_KEY=<random> node dist-temp/src/main.js`), the fixture (`node arb-monitor-ui/dev/fixture-backend.mjs`), and the UI (`cd arb-monitor-ui && LATENCY_BACKEND_URL=http://127.0.0.1:3997 npx next dev -p 3001`). Record the PIDs; stop all three at the end by PID (PowerShell `Stop-Process`, confirming each is `node`).
- [ ] **Step 3: Screenshots** (desktop 1440×900 and mobile 390×844) of: Overview, Market, System, Settings (disconnected, connected, error state after a failed connect), Trade (disconnected → disabled; connected → ticket; Review dialog; success result; 422 limits error; 502 unconfirmed warning), Account (connected, disconnected). Save under `C:\tmp\arb-screens\` (not in the repo).
- [ ] **Step 4: Checks per screenshot set** — read each image and verify: no emoji/glyph-icons; one nav item active; numbers right-aligned in mono; no overflow or clipped text at 390 px; focus ring visible on keyboard Tab; contrast acceptable on `--text-tertiary`; no console errors (`browser_console_messages`); no failed network requests other than the intentional fixture error cases.
- [ ] **Step 5: Fix what the screenshots show**, re-shoot the affected screens, and list any remaining visual nits honestly in the final report.

---

### Task 15: Docs, beads, final gates

- [ ] **Step 1: CLAUDE.md** — update: the UI is now buildable from the repo (`cd arb-monitor-ui && npm install && npx next build`; record whether `externalDir` worked or the scripted fallback is used; the standalone server entry path), the six routes and redirects, the proxy allow-list and `x-real-ip` forwarding, the deleted fiction (so nobody re-adds it), the `no-emoji.spec.ts` guard, `dev/fixture-backend.mjs` and its warning, and the removal of the "UI dependencies undeclared" gap.
- [ ] **Step 2: Final gates** — `npx jest -c jest.backend.config.js` green; `npx tsc -p tsconfig.build.json --noEmit` and `(cd arb-monitor-ui && npm run typecheck)` clean; `cd arb-monitor-ui && npx next build` succeeds; `npx eslint src` baseline not worse than 10 errors / 39 warnings.
- [ ] **Step 3: bd** — close `arbitary-5t2` with a summary; update `arbitary-k75` (UI done; remaining: Plan 3 rollout); keep `arbitary-u85` open.
- [ ] **Step 4: Report to the owner** with the screenshot list, the gates, the deleted pages (`/risk`, `/analytics`) and why, and ask whether to commit (do not commit unasked).

---

## Self-review (spec coverage)

| Spec §5 requirement | Task |
|---|---|
| Dark neutral flat look, one accent, green/red only for buy/sell and gain/loss | 6 (tokens) |
| Inter + JetBrains Mono tabular, self-hosted, Orbitron removed | 1 (deps), 6 |
| lucide icons, zero emoji, emoji guard test | 6, 13 |
| One sidebar, one entry per real route; duplicate nav removed | 7, 13 |
| Header shows connection state and key hint | 7 (TopBar key chip) |
| Settings: connection (write-only key/secret, permission checklist, IP warning, disconnect), limits + honest note, recent changes | 8 |
| Trade: Binance-only ticket → Review real order → result straight from Binance; no optimistic fill | 9 (state machine + tests) |
| Dual-Leg removed, Auto-trade removed | 9, 13 |
| Account with real valuation, unvalued assets labelled | 10 |
| Every dashboard number from Binance / feed / ledger | 11, 12, 13 (fiction deleted) |
| `arb-monitor-ui/package.json` so the UI builds from the repo | 1 |
| Forward `x-real-ip` so the audit log records the client | 4 |
| Structured backend errors surfaced to the user | 2, 4 |
| Screenshots of key screens at desktop and mobile | 14 |
| Added during planning: today's usage endpoint for the ticket | 3 |
| Added during planning: removal of `/risk` and `/analytics` (rendered invented data) | 13 |

**Not in this plan:** server rollout, `ARB_MASTER_KEY`, `.env` cleanup, the real-Postgres SQL dry-run, pm2 definition for the new standalone path (Plan 3).

**Type consistency:** `ApiError{status,code,message,violations}` (Task 2) is the only error type used by `describeError` (2), `useResource` (5), the ticket flow (9) and every panel; `OrderLimits`/`ExchangeStatus`/`Usage` hook types (5) match the backend responses; `checkTicket`'s `TicketContext.limits` is structurally `OrderLimits` (5); `flowReducer`'s `PlacedOrder` is the shape returned by `POST /api/trades/place` (the `Order` from the choke point).
