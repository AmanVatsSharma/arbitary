# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

<!-- BEGIN BEADS INTEGRATION v:1 profile:minimal hash:6cd5cc61 -->
## Beads Issue Tracker

This project uses **bd (beads)** for issue tracking. Run `bd prime` to see full workflow context and commands.

### Quick Reference

```bash
bd ready              # Find available work
bd show <id>          # View issue details
bd update <id> --claim  # Claim work
bd close <id>         # Complete work
```

### Rules

- Use `bd` for ALL task tracking — do NOT use TodoWrite, TaskCreate, or markdown TODO lists
- Run `bd prime` for detailed command reference and session close protocol
- Use `bd remember` for persistent knowledge — do NOT use MEMORY.md files

**Architecture in one line:** issues live in a local Dolt DB; sync uses `refs/dolt/data` on your git remote; `.beads/issues.jsonl` is a passive export. See https://github.com/gastownhall/beads/blob/main/docs/SYNC_CONCEPTS.md for details and anti-patterns.

## Agent Context Profiles

The managed Beads block is task-tracking guidance, not permission to override repository, user, or orchestrator instructions.

- **Conservative (default)**: Use `bd` for task tracking. Do not run git commits, git pushes, or Dolt remote sync unless explicitly asked. At handoff, report changed files, validation, and suggested next commands.
- **Minimal**: Keep tool instruction files as pointers to `bd prime`; use the same conservative git policy unless active instructions say otherwise.
- **Team-maintainer**: Only when the repository explicitly opts in, agents may close beads, run quality gates, commit, and push as part of session close. A current "do not commit" or "do not push" instruction still wins.

## Session Completion

This protocol applies when ending a Beads implementation workflow. It is subordinate to explicit user, repository, and orchestrator instructions.

1. **File issues for remaining work** - Create beads for anything that needs follow-up
2. **Run quality gates** (if code changed) - Tests, linters, builds
3. **Update issue status** - Close finished work, update in-progress items
4. **Handle git/sync by active profile**:
   ```bash
   # Conservative/minimal/default: report status and proposed commands; wait for approval.
   git status

   # Team-maintainer opt-in only, unless current instructions forbid it:
   git pull --rebase
   git push
   git status
   ```
5. **Hand off** - Summarize changes, validation, issue status, and any blocked sync/commit/push step

**Critical rules:**
- Explicit user or orchestrator instructions override this Beads block.
- Do not commit or push without clear authority from the active profile or the current user request.
- If a required sync or push is blocked, stop and report the exact command and error.
<!-- END BEADS INTEGRATION -->


## Production Server (IMPORTANT — READ BEFORE TOUCHING THE SERVER)

> **🚫 DO NOT DISTURB ANY OTHER APP RUNNING ON THIS SERVER.** It is shared. Every command you run there must provably affect only `arb-monitor` resources. If you cannot prove that, stop and ask the user.

### Server details

| | |
|---|---|
| Host | `145.223.22.72` (OS hostname `srv2009485`; "spacejam-new" was only the comment on the old SSH key) |
| Login | `ssh -i ~/.ssh/spacejam -o IdentitiesOnly=yes -o BatchMode=yes root@145.223.22.72` (`IdentitiesOnly` stops ssh offering other keys; `BatchMode` fails instead of hanging on a prompt) |
| SSH key | `~/.ssh/spacejam` (ed25519, no passphrase), fingerprint `SHA256:CxqTcbzv9TBCWJ9QoZRTGcv0upDjrPlm1kGc+xzD99k` — the only key to use for this server |
| Project root | `/opt/arb-monitor/` (see Deployment Layout) |

**Access status (2026-10-02): working.** `~/.ssh/spacejam` replaced the old `root@spacejam-new` RSA key, whose private half was never on this machine (the old public key may still sit in the server's `authorized_keys`; the user was asked to remove it). Do not try any other key in `~/.ssh` (`id_ed25519`, `webyne_vps-1`, `tutorlive_server`, `webyne_obsidian`) — they belong to other servers.

**What else runs on this server — not ours, leave alone** (recon 2026-10-02):
- pm2 apps `spacejam-api` (Node, :4000) and `spacejam-web` (Next.js, :3000). pm2 is **shared** with us, so a bare `pm2` command touches their apps too.
- nginx on 80/443 (enabled sites: `spacejam` — theirs, `admin.spacejam.in` — and our own `arbitary-vedpragya`), PostgreSQL 18 on 127.0.0.1:5432, Redis on 127.0.0.1:6379, `monarx-agent` (host security scanner). No docker.
- **`ufw` is inactive**: anything bound to `0.0.0.0` is reachable from the internet (a provider-level firewall was not checked). That is why our apps bind to loopback only.
- Ports taken: 22, 80, 443, 3000, 4000, 5432, 6379, 65529. Ours: 3100, 3101, 3102.
- Runtimes: Node v20.20.2 (**no global `WebSocket`**), npm 10.8.2, nginx 1.28.3.
- A project-agnostic copy of these facts for agents of **other** projects lives in `arbitary/SERVER-HANDOFF.md` (contains no secrets). Keep it in sync whenever ports, nginx sites, or shared resources change here.

### ⚠️ CRITICAL ISOLATION RULES

- **OTHER PROJECTS LIVE ON THIS SERVER.** Do NOT disturb them.
- Work **ONLY** on the `arbitary` project. Never stop, restart, edit, or delete services, files, databases, or configs belonging to other projects.
- Recon is read-only and comes first, every session: `ss -tlnp`, `pm2 list`, `systemctl list-units`, `docker ps`, `ls /opt /srv /var/www`. Record what belongs to others, then leave it alone.
- Name the target explicitly in every process-manager command (`pm2 restart arb-monitor-api`, `systemctl restart arb-monitor-api`). **Never** use blanket forms: `pm2 restart|stop|delete|kill all`, `pm2 flush`, `killall node`, `pkill node`, `systemctl restart nginx`, `docker system prune`, `ufw reset`/`ufw disable`, `rm -rf` outside `/opt/arb-monitor/`.
- Never edit shared config (nginx global/default sites, system crontab, firewall rules, `/etc/environment`, shared Node/npm). A new, separately named file for this project is the most that is acceptable, and only after the user approves. The one such file already exists: `/etc/nginx/sites-available/arbitary-vedpragya` (see Deployment Layout for the safe-edit routine).
- Before choosing ports, paths, database names, or systemd/pm2 service names, **always check what already exists first** (`ss -tlnp`, `ls /opt /srv /var/www`, `systemctl list-units`, `pm2 list`, `docker ps`).
- Use dedicated, namespaced resources for this project only:
  - Deploy path: `/opt/arb-monitor/`
  - Database: `arb_monitor` (PostgreSQL) — never touch other DBs
  - Service names: `arb-monitor-api`, `arb-monitor-ui`
  - Ports: check availability first, then claim (e.g. 3100/3101 if free)
- Never run global updates/upgrades (`apt upgrade`, `npm i -g` bulk installs) that could affect other projects.
- If any command would touch a shared resource (nginx global config, PostgreSQL `postgres` user, system-wide Node), stop and reassess.

### Deployment Layout (this project only)

```
/opt/arb-monitor/
├── ecosystem.config.js   # pm2 definitions for both apps; start with --only <name>
├── api/                  # NestJS backend: dist-temp/, node_modules/, rollback copies *.bak-<timestamp>
│   └── .env              # PORT=3100 HOST=127.0.0.1 SSE_PORT=3102 DATABASE_URL BINANCE_*
└── ui/                   # Next.js standalone bundle (server.js) — port 3101
```

**State (2026-10-02):** both apps online under pm2 (`arb-monitor-api`, `arb-monitor-ui`), bound to **127.0.0.1 only** — API :3100, standalone SSE :3102, UI :3101. Verified unreachable from the internet. Binance feed live; Postgres `arb_monitor` (user `arb_monitor`, localhost) connected, `arb_*` tables auto-created.

- **Binance mode is TESTNET.** `api/.env` has `BINANCE_BASE_URL=https://testnet.binance.vision`, so orders placed through the deployed app are fake-money. Going live needs mainnet keys plus `https://api.binance.com` — only on the user's explicit instruction, and the keys go in the server `.env` (or `POST /api/execution/config` through the tunnel), never into chat.
- **Public URL: `https://arbitary.vedpragya.com`** (DNS A record → this server). nginx terminates TLS and proxies **only the UI** (`127.0.0.1:3101`); the API is never proxied directly. **No login — since 2026-10-02 the site is open to anyone (owner decision).** The app has no auth of its own, so anyone can reach every UI route and every `/api/*` proxy route, including order placement and credential config. **Caveat: if real exchange keys are ever connected while the site is open, anyone can place real orders on that account and replace the keys.** Right now the server is on the Binance testnet with no client keys, so the exposure is fake-money only. To re-enable the login: add `auth_basic "arb-monitor"; auth_basic_user_file /opt/arb-monitor/.htpasswd;` to the 443 server block (the old hashed `.htpasswd` and the pre-removal site file `sites-available/arbitary-vedpragya.bak-basic-auth` are kept), then `nginx -t` and reload.
  - nginx: our one file is `/etc/nginx/sites-available/arbitary-vedpragya` (symlinked in `sites-enabled`; `.bak-phase1` is the pre-HTTPS copy). It has its own upstream `arb_monitor_ui_upstream`, `proxy_buffering off` + `proxy_read_timeout 3600s` for the SSE stream, and its own `arb-monitor.{access,error}.log`. Because the site is open, it applies per-IP limits (`limit_req` 20 r/s burst 60, `limit_conn` 20, HTTP 429) using zones defined in our own `/etc/nginx/conf.d/arb-monitor-limits.conf`, so anonymous load can't starve the other apps.
  - TLS: certbot lineage `arbitary.vedpragya.com` (webroot `/var/www/html`, expires 2026-12-31), renewed by the server's shared `certbot.timer`.
  - Any nginx change: edit only our file, run `nginx -t`, and only then `systemctl reload nginx` — never `restart`. After a reload, confirm `admin.spacejam.in` still answers as before (`curl -sk --resolve admin.spacejam.in:443:127.0.0.1 https://admin.spacejam.in/` → 307).
- **SSH tunnel** (still works, bypasses basic auth; useful for debugging): `ssh -i ~/.ssh/spacejam -o IdentitiesOnly=yes -N -L 3101:127.0.0.1:3101 root@145.223.22.72`, then `http://localhost:3101`.
- **Why the apps stay loopback-only:** no endpoint is authenticated (see Conventions) and the firewall is off, so the only public path is the basic-auth'd nginx site above. `HOST=127.0.0.1` is read by `src/main.ts` and `src/sse-server.ts`; the UI is bound by `HOSTNAME=127.0.0.1` in its pm2 env, and reaches the API via `LATENCY_BACKEND_URL=http://127.0.0.1:3100`. Don't loosen any of these before auth exists.
- **`--experimental-websocket`** is set as `node_args` for the API in `ecosystem.config.js`. The code uses the global `WebSocket`, which Node 20 lacks (Node ≥22 has it); without the flag the feed silently sits on its REST fallback.
- **`api/.env` has CRLF line endings.** `dotenv` copes; shell `source` does not (a stray `\r` lands in values — e.g. `database "arb_monitor\r" does not exist`). Never source it; read it with `dotenv` or strip `\r`. When inspecting it, print variable names or lengths only, never values.
- **`pm2 save` has not been run.** pm2 is shared (a `pm2-root` systemd unit resurrects every app from one dump), so after a reboot the arb apps will not return until the user approves a `pm2 save`.

**Deploy procedure** (what was done; repeat for updates, always inside `/opt/arb-monitor/` and naming `arb-monitor-*`):
1. **API.** Build clean into a scratch dir (`npx tsc -p tsconfig.build.json --outDir <scratch>/dist-temp`) so stray old files don't ship. Deploy `package.json` = repo `dependencies` minus `@arb-monitor/shared-types` (type-only at runtime) plus `tslib` (needed by `importHelpers`); make its lockfile with `npm install --package-lock-only --omit=dev`. Tar `dist-temp package.json package-lock.json`, `scp` to `/opt/arb-monitor/`, then on the server: `mv dist-temp dist-temp.bak-<ts>`, extract, `npm ci --omit=dev`, `pm2 restart arb-monitor-api`.
2. **UI.** See "Known tooling gaps" for the scratch build. Ship `.next/standalone` as `/opt/arb-monitor/ui/`, then `pm2 start /opt/arb-monitor/ecosystem.config.js --only arb-monitor-ui` (first time) or `pm2 restart arb-monitor-ui`.
3. **Verify:** `ss -tlnp | grep -E ':(3100|3101|3102)'` shows only `127.0.0.1`; `curl` the UI and `/api/stream/status` from the server; confirm from the laptop that 3100–3102 time out; confirm `pm2 list` shows the `spacejam-*` apps with unchanged pids and restart counts.
- Git Bash gotcha: `tar -f C:/...` is parsed as a remote host — use `/c/...` paths.

## Build & Test

Run from `arb-monitor/` (the Nx workspace root, inside the `arbitary` monorepo) unless noted. The root `package.json` has `"scripts": {}`, so there are no npm scripts. `README.md`, `Dockerfile`, `docker-compose.yml` and `.github/workflows/ci.yml` describe an older Nx layout (`apps/arb-monitor`, `npm run build -- --projects …`) and do not work as written.

```bash
# shared-types — build first; its package.json `main` points at the gitignored dist/ (run from arb-monitor/shared-types/)
npx tsc src/index.ts --ignoreConfig --outDir dist/shared-types/src --declaration --module commonjs --target es2015 --esModuleInterop --skipLibCheck

# Backend (NestJS) — plain tsc, not Nx
npx tsc -p tsconfig.build.json --noEmit    # type-check only
npx tsc -p tsconfig.build.json             # compile to dist-temp/
node dist-temp/src/main.js                 # API on :3000 (+ standalone SSE server on :3001)
npx eslint src                             # lint; baseline is 12 errors / 34 warnings

# Frontend (Next.js) — see "Known tooling gaps": its dependencies are not installed
npx nx serve arb-monitor-ui                # dev server on :3001
```

**Backend tests.** `src/**/*.spec.ts` is not picked up by `nx test` or the root `jest.config.ts` — those only see `apps/arb-monitor`, `shared-types` and `apps-e2e`, so `npx jest src/...` reports "0 matches". Use an inline config. It must point at `tsconfig.build.json`: TypeScript 6 no longer auto-loads `@types/*`, and `tsconfig.nest.json` sets no `types`, so `it`/`expect` are undefined under it.

```bash
CFG='{"testEnvironment":"node","testMatch":["<rootDir>/src/**/*.spec.ts"],"transform":{"^.+[.]ts$":["ts-jest",{"tsconfig":"tsconfig.build.json"}]}}'
npx jest --config "$CFG"                                              # all
npx jest --config "$CFG" src/app/arbitrage/arbitrage.engine.spec.ts   # one file
npx jest --config "$CFG" -t "estimates max drawdown"                  # one test by name
```

Baseline: 29 pass, 7 fail — all in `pnl-calculator.service.spec.ts`, which is stale (`PnLCalculatorService` now injects `DatabaseService`; the spec doesn't provide it).

**Known tooling gaps** (real, not yet fixed):
- `next`, `react`, `react-dom` and `@nx/next` are declared in no `package.json` and absent from `package-lock.json`, so the UI can't be built from a fresh checkout (`arb-monitor-ui/` has no `package.json`). The deployed UI was therefore built in a **scratch dir outside the repo**: copy `arb-monitor-ui/{src,public}` and `shared-types/src` into it, with `next@15.5.27`, `react@^19`, `react-dom@^19`, `typescript@~5.9` (not 6), `@types/{react,react-dom,node}`. Needed tweaks: `shared-types/src` goes *inside* the UI dir with tsconfig path `./shared-types/src/index.ts` (Next won't transpile sources outside the project dir); drop `.swcrc` and the `@nx/next` reference in `index.d.ts`; use a `next.config.mjs` with `output: 'standalone'`, `outputFileTracingRoot` = the UI dir, `images.unoptimized: true`, `eslint.ignoreDuringBuilds: true`. After `next build`, copy `.next/static` and `public` into `.next/standalone` and delete `node_modules/@img` and `node_modules/sharp` (Windows binaries) before shipping. Installing Next into the repo's `node_modules` ad hoc lasts only until the next `npm install` prunes it.
- `dotenv` was previously undeclared and crash-looped the server API (`Cannot find module 'dotenv/config'`); it is now declared in `package.json` (`^16.4.7`). The lockfile was updated with `--package-lock-only`.

## Architecture Overview

`arbitary/` is a **single git monorepo** — remote `github.com/AmanVatsSharma/arbitary` (**private**), branch `master` — holding three projects. Each was imported with its full history under its own folder (`git log -- arb-monitor/` works):

> **Git notes (2026-10-03).** The three former nested repos were merged into this one; their original `.git` directories and verified `git bundle`s are kept **outside the project** in `../arbitary-git-backups/` (`arb-monitor.git`, `arb-engine.git`, `arb-ui.git` and `*.bundle`). Never re-create nested `.git` directories. Only a root-level `.github/` runs on GitHub, so `arb-monitor/.github/workflows/ci.yml` is inert (it was broken anyway). `.env.*` (except `.env.example`) is gitignored — keep it that way, the repo history is permanent. Run Nx/npm commands from `arb-monitor/` as before. This file and `SERVER-HANDOFF.md` describe the production server (IP, hosts, other project names) — **never make this repo public**. Beads/Dolt data is not pushed (only bd's config files are tracked).

- **arb-monitor/** — the product. An Nx workspace on paper, but the backend that actually runs is compiled with plain `tsc`.
  - `src/` — the **live** NestJS backend (`src/main.ts`, module wiring in `src/app/app.module.ts`). `apps/arb-monitor/` is an older Nx/webpack copy with its own `main.ts` and different modules (`exchange/`, `arb/`, `rebalance/`); it is what `nx build|test arb-monitor` and the README target, and it is not what runs in production.
  - `arb-monitor-ui/` — Next.js app-router dashboard (Market / Arbitrage / Execute / History / Binance views).
  - `shared-types/` — `@arb-monitor/shared-types`. The backend resolves it through the `file:shared-types` symlink in `node_modules` (hence the `dist/` build step); the UI maps the same name straight to `shared-types/src` via tsconfig `paths`.
  - `crates/` + `Cargo.toml` — a second, untracked Rust workspace (`arb-core`, `arb-cli`, `arb-daemon`, `arb-executor`, `arb-integrations`; Rust 1.77). Not wired into the Node build or the deploy; not built or verified here.
- **arb-engine/** — separate Rust workspace (tokio, axum, SQLite), not deployed here. `cargo build --workspace` / `cargo test --workspace`. Its own rules: `snake_case`, tokio + tracing for all async I/O, no `unwrap()` in prod paths.
- **arb-ui/** — separate, in-progress Vite + React + i18n (EN/ZH) front end on :5173; no backend wiring yet.

### Backend data flow (`src/app`)

- **Quotes → opportunities → stream.** `market/MarketStreamService` holds one Binance WebSocket (backoff + jitter reconnect, staleness watchdog, REST fallback) and emits `ticker$`. `quotes/MultiExchangeQuotesService` merges that with OKX/KuCoin/MEXC REST polls every `QUOTES_POLL_INTERVAL_MS` (each response's RTT doubles as that exchange's latency estimate) and runs `quotes/ArbitrageService.compute` — fee-aware, taker on both legs, stale quotes dropped. `stream/StreamController` multiplexes `snapshot`/`quotes`/`latency`/`heartbeat` onto one `@Sse('market')` channel at `/api/stream/market`.
- **Second SSE server.** The same payload is also pushed through `publishQuotes` to a standalone `http` server (`src/sse-server.ts`, `SSE_PORT`, default 3001). The UI does not consume it. A bind failure is swallowed — it logs "failed to start" and `main.ts` still logs "running" — and 3001 is also the Nx UI dev port, so in dev whichever starts second silently loses.
- **Execution.** `execution/ExecutionController` (`/api/execution/{place,cancel/:id,orders,account,my-trades,config}`) → `ExecutionService` → abstract `ExecutionStrategy`, whose only implementation is `BinanceExecutionStrategy` (HMAC-signed Binance Spot REST). Credentials come from `BINANCE_API_KEY` / `BINANCE_API_SECRET` / `BINANCE_BASE_URL`, or at runtime from `POST /api/execution/config` (which mutates `process.env`). `BINANCE_BASE_URL=https://testnet.binance.vision` selects the testnet. Orders and fills are pushed over socket.io (`WsEventsGateway`, namespace `events`) and persisted by `database/DatabaseService`.
- **Persistence.** `DatabaseService` wraps a `pg` Pool on `DATABASE_URL`, creates its `arb_*` tables idempotently on boot, and degrades to memory-only if Postgres is unreachable — trading continues, history is lost on restart.
- **Auto-trade.** `auto-trade/AutoTradeService` holds in-memory config (disabled by default, `minSpreadBps` 25). `evaluate()` is called only from `AutoTradeController` with observations the client posts; no server-side scheduler drives it.
- **Two arbitrage calculators.** `quotes/ArbitrageService` feeds the dashboard. `arbitrage/ArbitrageEngine` (hard-coded 0.9985 net factor and 0.1% threshold) is separate and is consumed only by `ReportingService`. Don't assume a change to one affects the other.

### Frontend

Market data arrives over SSE via the Next proxy route `app/api/stream/[...path]` into `lib/stream-store.ts`; trading state lives in `lib/trading-store.ts`. Everything else goes through per-endpoint route handlers in `app/api/**` that forward to `LATENCY_BACKEND_URL` (default `http://localhost:3000`).

## Conventions & Patterns

- All trades are **real exchange trades** — no mocks/stubs anywhere. Binance signed requests auto-inject `timestamp`/`recvWindow`; the auth circuit breaker pauses signed requests for 60s after HTTP 401 / `-2015` (calling `configure()` with new credentials resets it).
- **No endpoint is authenticated.** `UseGuards` is imported in the execution, portfolio and risk controllers but never applied, and `main.ts` enables CORS for every origin (the socket.io gateway uses `*` too). `POST /api/execution/place` submits real orders and `POST /api/execution/config` replaces the exchange credentials, so the API must never be reachable from an untrusted network. In production the only protection is loopback binding (`HOST=127.0.0.1`) plus per-IP rate limits; the nginx basic auth in front of `https://arbitary.vedpragya.com` was removed on the owner's instruction, so the site is open. See Deployment Layout.
- `src/app/config.ts` (`appConfig`) is the single typed source for tunables, each overridable by env var (`QUOTES_POLL_INTERVAL_MS`, `FEE_BPS_<EXCHANGE>`, `BASE_ASSET`/`QUOTE_ASSET`, …). Defaults: BTC/USDT, taker fee 10 bps (MEXC 5).
- Backend TypeScript is non-strict (`strict: false`); the Next app is `strict: true`.
- Store selectors must return stable references (no inline `.filter()` in `useSyncExternalStore` selectors) — see `lib/stream-store.ts` and `lib/trading-store.ts`.
