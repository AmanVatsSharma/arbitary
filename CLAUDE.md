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
├── api/                  # NestJS backend: dist-temp/, node_modules/
│   └── .env              # PORT=3100 HOST=127.0.0.1 SSE_PORT=3102 DATABASE_URL ARB_MASTER_KEY BINANCE_SYMBOL
├── ui/                   # Next.js standalone bundle (server.js at its top level) — port 3101
├── api.bak-<ts>/ ui.bak-<ts>/   # previous release, kept for instant rollback (see Deploy procedure)
└── _incoming/            # uploaded release tarballs + SHA256SUMS (delete once no longer needed)
```

**State (2026-10-03 20:38 UTC, commit `09d9bea`+):** the **reworked mainnet-only build is deployed**. Both apps online under pm2 (`arb-monitor-api`, `arb-monitor-ui`), bound to **127.0.0.1 only** — API :3100, standalone SSE :3102, UI :3101. Verified unreachable from the internet. Binance feed live; Postgres `arb_monitor` (user `arb_monitor`, localhost) connected, all six `arb_*` tables present (orders, fills, pnl_reports, credentials, settings, audit_log). Release dirs from this deploy: `api.bak-20261003-203845`, `ui.bak-20261003-203845`.

- **The deployed app is mainnet-only and has NO Binance key connected yet** (`GET /api/settings/exchange` → `connected:false`), so nothing can trade until a key is connected in Settings. It has no testnet or base-URL setting and ignores `BINANCE_*` key/secret/URL env vars; the client's key lives in the encrypted `arb_credentials` table. `ARB_MASTER_KEY` (32 random bytes, generated on the server, never printed or committed) lives only in `api/.env`: losing it makes stored keys undecryptable (they must be re-entered), so keep `.env` with the server's backups. The live `.env` no longer contains the old testnet key, secret or base URL, **but `api.bak-20261003-203845/.env` still does** (testnet key): treat it as sensitive and delete that directory once the new release is trusted. Going live with real money is only on the user's explicit instruction, and keys never go into chat.
- **Public URL: `https://arbitary.vedpragya.com`** (DNS A record → this server). nginx terminates TLS and proxies **only the UI** (`127.0.0.1:3101`); the API is never proxied directly. **No login — since 2026-10-02 the site is open to anyone (owner decision).** The app has no auth of its own, so anyone can reach every UI route and every `/api/*` proxy route, including order placement and credential config. **Caveat: if real exchange keys are ever connected while the site is open, anyone can place real orders on that account and replace the keys.** The deployed app is mainnet-only and no key is connected yet, so today nothing can trade; the moment a real key is connected in Settings, that account is exposed exactly as described. To re-enable the login: add `auth_basic "arb-monitor"; auth_basic_user_file /opt/arb-monitor/.htpasswd;` to the 443 server block (the old hashed `.htpasswd` and the pre-removal site file `sites-available/arbitary-vedpragya.bak-basic-auth` are kept), then `nginx -t` and reload.
  - nginx: our one file is `/etc/nginx/sites-available/arbitary-vedpragya` (symlinked in `sites-enabled`; `.bak-phase1` is the pre-HTTPS copy). It has its own upstream `arb_monitor_ui_upstream`, `proxy_buffering off` + `proxy_read_timeout 3600s` for the SSE stream, and its own `arb-monitor.{access,error}.log`. Because the site is open, it applies per-IP limits (`limit_req` 20 r/s burst 60, `limit_conn` 20, HTTP 429) using zones defined in our own `/etc/nginx/conf.d/arb-monitor-limits.conf`, so anonymous load can't starve the other apps.
  - TLS: certbot lineage `arbitary.vedpragya.com` (webroot `/var/www/html`, expires 2026-12-31), renewed by the server's shared `certbot.timer`.
  - Any nginx change: edit only our file, run `nginx -t`, and only then `systemctl reload nginx` — never `restart`. After a reload, confirm `admin.spacejam.in` still answers as before (`curl -sk --resolve admin.spacejam.in:443:127.0.0.1 https://admin.spacejam.in/` → 307).
- **SSH tunnel** (still works, bypasses basic auth; useful for debugging): `ssh -i ~/.ssh/spacejam -o IdentitiesOnly=yes -N -L 3101:127.0.0.1:3101 root@145.223.22.72`, then `http://localhost:3101`.
- **Why the apps stay loopback-only:** no endpoint is authenticated (see Conventions) and the firewall is off, so the only public path is the basic-auth'd nginx site above. `HOST=127.0.0.1` is read by `src/main.ts` and `src/sse-server.ts`; the UI is bound by `HOSTNAME=127.0.0.1` in its pm2 env, and reaches the API via `LATENCY_BACKEND_URL=http://127.0.0.1:3100`. Don't loosen any of these before auth exists.
- **`--experimental-websocket`** is set as `node_args` for the API in `ecosystem.config.js`. The code uses the global `WebSocket`, which Node 20 lacks (Node ≥22 has it); without the flag the feed silently sits on its REST fallback.
- **`api/.env` has CRLF line endings.** `dotenv` copes; shell `source` does not (a stray `\r` lands in values — e.g. `database "arb_monitor\r" does not exist`). Never source it; read it with `dotenv` or strip `\r`. When inspecting it, print variable names or lengths only, never values.
- **pm2 persistence (done 2026-10-03).** pm2 is shared: the `pm2-root` systemd unit (enabled) runs `pm2 resurrect` from one dump, `/root/.pm2/dump.pm2`, which now holds `spacejam-web`, `spacejam-api`, `arb-monitor-api`, `arb-monitor-ui`. **Never run a plain `pm2 save` there:** it rewrites the *other project's* entries with whatever they are running right now, and at the time `spacejam-api`'s live env differed from its saved one (`DATABASE_SYNCHRONIZE`, plus shell-session noise), so a plain save would have changed what resurrects for them without their say-so. What was done instead: copy the dump to `dump.pm2.pre-arb-<ts>`, `pm2 save --force`, then rewrite the dump as *their original entries unchanged + our two entries from the new save* (`node` one-liner: keep entries whose names were in the backup, append the rest), and verify their entries are deep-equal to the backup. Repeat that merge whenever our apps' pm2 config changes (e.g. a new `ecosystem.config.js`); a plain `pm2 restart arb-monitor-*` changes nothing in the dump. The saved `arb-monitor-api` entry carries `--experimental-websocket`; `.env` is still read from the cwd by dotenv at runtime.
- **Known gap after a reboot.** `pm2-root.service` is not ordered after `postgresql`, and `DatabaseService` tries to connect once at boot and never retries. If the API wins the race, it runs without a database (trading disabled, Settings says "database unavailable") until `pm2 restart arb-monitor-api`. Fail-closed, not unsafe; tracked as a bead.

**Deploy procedure** (what was done on 2026-10-03; repeat for updates, always inside `/opt/arb-monitor/` and naming `arb-monitor-*`). Stage everything beside the live dirs, prove it, then swap directories: the swap is two `mv`s and a named restart, and the old dir is the rollback.
0. **Recon first, read-only** (`ss -tlnp`, `pm2 jlist`, `ls /opt /srv /var/www`) and record the `spacejam-*` pids and restart counts to compare afterwards. Commit the release; build from the committed tree.
1. **Build.** API: `npx tsc -p tsconfig.build.json --outDir <scratch>/api/dist-temp` (clean scratch so stray files don't ship). The deployed `package.json`/lockfile are the server's existing ones as long as the repo `dependencies` (minus `@arb-monitor/shared-types`, plus `tslib`) are unchanged; if they changed, regenerate with `npm install --package-lock-only --omit=dev`. UI: `cd arb-monitor-ui && npm ci && npm run build`; ship `.next/standalone` as the new `ui/` with `.next/static` and `public` copied in (flat layout: `server.js` at the top level, no native binaries, so a Windows build is safe). Tar with `tar --owner=0 --group=0 --numeric-owner`, write `SHA256SUMS`, `scp` into `/opt/arb-monitor/_incoming/`, and `sha256sum -c` on the server. Git Bash: use `/c/...` paths for `tar -f`.
2. **Stage the API** in `api-next/` (copy `package.json` + lockfile from `api/`, extract `dist-temp`, `npm ci --omit=dev`). Copy `api/.env` to `api-next/.env`, edit only the copy (`sed -i` on names; add `ARB_MASTER_KEY` generated on the server with `node -e "process.stdout.write(require('crypto').randomBytes(32).toString('base64'))"`, never print it), `chmod 600`.
3. **Rehearse.** Copy `deploy/db-dry-run.cjs` into `api-next/`, run `node db-dry-run.cjs` (real code, real Postgres, one transaction, always rolled back; verifies the schema is unchanged afterwards), delete it. Then boot `api-next` outside pm2 on spare loopback ports (`PORT=3190 HOST=127.0.0.1 SSE_PORT=3191 node --experimental-websocket dist-temp/src/main.js`), exercise the endpoints (place must return 409 `exchange_not_connected`, a `baseUrl` must return 400), and kill that PID.
4. **Swap, API first:** `mv api api.bak-<ts> && mv api-next api && pm2 restart arb-monitor-api`, poll `curl 127.0.0.1:3100/api/settings/exchange` for `"masterKey":true`. **If unhealthy, roll back before touching the UI:** `mv api api.failed-<ts> && mv api.bak-<ts> api && pm2 restart arb-monitor-api`. Then the same for the UI: `mv ui ui.bak-<ts> && mv ui-next ui && pm2 restart arb-monitor-ui`, poll `/settings` and `/api/settings/exchange` on `:3101`; rollback mirrors the API's. API and UI are a pair (new endpoints and `valueUsd`), so deploy them back to back. Use named `pm2 restart` only, never `all`; do not `pm2 save` without the user's approval.
5. **Verify** (do not trust the swap script's own checks): `ss -tlnp | grep -E ':(3100|3101|3102)'` shows only `127.0.0.1`; every page returns 200 on `https://arbitary.vedpragya.com`, the SSE stream flows through nginx; from the laptop 3100–3102 give no response; `pm2` shows the `spacejam-*` pids and restart counts identical to the recon; `admin.spacejam.in` still answers 307; the live `.env` names contain no `BINANCE_API_*`/`BINANCE_BASE_URL`.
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
npx eslint src                             # lint; baseline is 10 errors / 39 warnings (none in settings/, execution/, portfolio/)

# Frontend (Next.js) — self-contained: arb-monitor-ui/ has its own package.json + lockfile and its own pinned TypeScript 5.9
cd arb-monitor-ui
npm ci                                     # first time / after pulling
npm run typecheck                          # use THIS, not the root tsc: root TypeScript 6 fails with TS2882 on CSS imports
npm run build                              # standalone production build (see Deploy procedure for its layout)
LATENCY_BACKEND_URL=http://127.0.0.1:3999 npm run dev   # dev server on :3001, backend URL is whatever you started
```

**Backend tests.** `src/**/*.spec.ts` is not picked up by `nx test` or the root `jest.config.ts` (they only see `apps/arb-monitor`, `shared-types`, `apps-e2e`). Use `jest.backend.config.js`, which points at `tsconfig.build.json` — TypeScript 6 no longer auto-loads `@types/*`, and `tsconfig.nest.json` sets no `types`, so `it`/`expect` would be undefined under it.

```bash
npx jest -c jest.backend.config.js                                              # all
npx jest -c jest.backend.config.js src/app/execution/guardrail.spec.ts          # one file
npx jest -c jest.backend.config.js -t "rejects any exchange other than binance" # one test by name
```

Baseline (2026-10-06): **58 suites, 562 tests, all passing** (40 backend suites under `src/`, 18 UI suites under `arb-monitor-ui/src/lib/`; the 10 under `src/app/microstructure/` use real captured exchange frames and known-delay synthetic series). The same config runs the UI's pure-logic specs, so those must use relative imports only (no `@/` alias, no React). Jest may print "a worker process has failed to exit gracefully": that is timers in backend specs, not a failure (`--detectOpenHandles` reports none). Test doubles (stubs of `fetch`, the DB, the Binance gateway) live only in `*.spec.ts`; the app has no mock/paper/testnet path and no test ever sends a real order. SQL strings are only exercised against a fake pool — verify them against real Postgres in a rolled-back transaction before the first deploy of schema changes.

**Tooling notes.**
- The UI is now buildable from a fresh checkout (the old "scratch dir outside the repo" workaround is retired): `arb-monitor-ui/package.json` declares `next@15.5.27`, `react@^19`, `typescript@~5.9` (not 6), `lucide-react` and the two `@fontsource-variable` fonts. `next.config.mjs` sets `output: 'standalone'`, `experimental.externalDir` (so it compiles `../shared-types/src` in place), `outputFileTracingRoot` = the UI folder itself (so `.next/standalone/server.js` is flat, matching the server's pm2 `script`; tracing from the parent would nest it under `arb-monitor-ui/`), and excludes the platform-specific `sharp`/`@img` binaries from the bundle, so a Windows build no longer ships Windows binaries. `eslint.ignoreDuringBuilds` is on and there is no UI lint setup yet.
- **Never run `npm run build` while `npm run dev` is running in `arb-monitor-ui/`:** both write `.next/`, and the dev server then answers 500 "Cannot find module". Stop the dev server by PID (confirm its command line is this project's `next/dist/server/lib/start-server.js`), delete the git-ignored `.next/`, and start it again.
- `dotenv` was previously undeclared and crash-looped the server API (`Cannot find module 'dotenv/config'`); it is now declared in `package.json` (`^16.4.7`). The lockfile was updated with `--package-lock-only`.

## Architecture Overview

`arbitary/` is a **single git monorepo** — remote `github.com/AmanVatsSharma/arbitary` (**private**), branch `master` — holding three projects. Each was imported with its full history under its own folder (`git log -- arb-monitor/` works):

> **Git notes (2026-10-03).** The three former nested repos were merged into this one; their original `.git` directories and verified `git bundle`s are kept **outside the project** in `../arbitary-git-backups/` (`arb-monitor.git`, `arb-engine.git`, `arb-ui.git` and `*.bundle`). Never re-create nested `.git` directories. Only a root-level `.github/` runs on GitHub, so `arb-monitor/.github/workflows/ci.yml` is inert (it was broken anyway). `.env.*` (except `.env.example`) is gitignored — keep it that way, the repo history is permanent. Run Nx/npm commands from `arb-monitor/` as before. This file and `SERVER-HANDOFF.md` describe the production server (IP, hosts, other project names) — **never make this repo public**. Beads/Dolt data is not pushed (only bd's config files are tracked).

- **arb-monitor/** — the product. An Nx workspace on paper, but the backend that actually runs is compiled with plain `tsc`.
  - `src/` — the **live** NestJS backend (`src/main.ts`, module wiring in `src/app/app.module.ts`). `apps/arb-monitor/` is an older Nx/webpack copy with its own `main.ts` and different modules (`exchange/`, `arb/`, `rebalance/`); it is what `nx build|test arb-monitor` and the README target, and it is not what runs in production.
  - `arb-monitor-ui/` — Next.js app-router dashboard: Overview, Market, Trade, Account, System, Settings (see Frontend below).
  - `shared-types/` — `@arb-monitor/shared-types`. The backend resolves it through the `file:shared-types` symlink in `node_modules` (hence the `dist/` build step); the UI maps the same name straight to `shared-types/src` via tsconfig `paths`.
  - `crates/` + `Cargo.toml` — a second, untracked Rust workspace (`arb-core`, `arb-cli`, `arb-daemon`, `arb-executor`, `arb-integrations`; Rust 1.77). Not wired into the Node build or the deploy; not built or verified here.
- **arb-engine/** — separate Rust workspace (tokio, axum, SQLite), not deployed here. `cargo build --workspace` / `cargo test --workspace`. Its own rules: `snake_case`, tokio + tracing for all async I/O, no `unwrap()` in prod paths.
- **arb-ui/** — separate, in-progress Vite + React + i18n (EN/ZH) front end on :5173; no backend wiring yet.

### Backend data flow (`src/app`)

- **Quotes → opportunities → stream.** `market/MarketStreamService` holds one Binance WebSocket (backoff + jitter reconnect, staleness watchdog, REST fallback) and emits `ticker$`. `quotes/MultiExchangeQuotesService` merges that with OKX/KuCoin/MEXC REST polls every `QUOTES_POLL_INTERVAL_MS` (each response's RTT doubles as that exchange's latency estimate) and runs `quotes/ArbitrageService.compute` — fee-aware, taker on both legs, stale quotes dropped. `stream/StreamController` multiplexes `snapshot`/`quotes`/`latency`/`heartbeat` onto one `@Sse('market')` channel at `/api/stream/market`.
- **Second SSE server.** The same payload is also pushed through `publishQuotes` to a standalone `http` server (`src/sse-server.ts`, `SSE_PORT`, default 3001). The UI does not consume it. A bind failure is swallowed — it logs "failed to start" and `main.ts` still logs "running" — and 3001 is also the Nx UI dev port, so in dev whichever starts second silently loses.
- **Execution — one choke point.** The only code that places an order is `ExecutionService.placeOrder` (reached from `ExecutionController` `POST /api/execution/place` and `TradesController` `POST /api/trades/place`). In order: `parseOrderRequest` (explicit exact `symbol`; `exchange` is one of `binance|okx|kucoin|mexc`, absent means `binance`; OKX and KuCoin need a USDT-quoted symbol) → enabled? (`ENABLED_VENUES`, else **400** `exchange_not_enabled`) → connected? (else **409** `exchange_not_connected`) → `GuardrailService` (symbol allowlist, per-order and per-day USD caps, fail-closed without a fresh reference price or without the DB → **422**/**503**) → `BinanceExecutionStrategy` (HMAC-signed, **mainnet only**, constant `BINANCE_BASE_URL` in `execution/binance-constants.ts`) → persist (`arb_orders`, with `notional_usd`) → audit. Placements are serialised. A definitive Binance 4xx is stored as `failed`; an *unconfirmed* failure (timeout/5xx) is stored as `unknown` **with** its notional so the daily limit can't undercount an order that may exist. Market-order `avgFillPrice` = `cummulativeQuoteQty / executedQty`. `dailyWindowStart()` (`execution/daily-window.ts`) is the single owner-policy function defining "per day" (currently the UTC calendar day). Orders and fills are pushed over socket.io (`WsEventsGateway`, namespace `events`).
- **Venues (foundation for orders on every exchange, 2026-10-06; spec `arb-monitor/docs/superpowers/specs/2026-10-06-multi-exchange-orders-design.md`, plan 1 `.../plans/2026-10-06-venue-foundation.md`).** `execution/venues/`: `ExchangeVenue` (what `ExecutionService` needs from an exchange: `id`, `label`, `isConfigured`, `execute`, `cancel`, `getOrder`, `getOpenOrders`, `classifyError`), `VenueRegistry` (id to adapter, plus which ids may place orders) and `parseEnabledVenues`. **`ENABLED_VENUES` (env, default `binance`) is the master switch: deploying code for an exchange enables nothing until the owner lists it.** Only Binance has an adapter today (`BinanceExecutionStrategy` implements `ExchangeVenue`); OKX, KuCoin and MEXC adapters, per-exchange Settings and balances, the Trade page picker and the two-leg ticket are the later plans. `classifyHttpError` is the shared rule (HTTP 4xx = definitive, else unconfirmed and counted toward the daily limit). The guardrail prices Binance from the market stream as before, and any other exchange from its own recorded feed via `MicrostructureService.referenceQuote` (live feed, last MESSAGE within 10 s, the feeds' instrument only; otherwise it refuses). The credential vault now binds ciphertext to its exchange (`encrypt(plain, exchange)`; Binance's bytes are unchanged, proven by a legacy-format test) and `arb_credentials` has a nullable `api_passphrase_enc` (idempotent `ADD COLUMN IF NOT EXISTS`: **rehearse with `deploy/db-dry-run.cjs` before the next deploy**; the script compares `arb_orders` columns, extend it to `arb_credentials`). The cancel, open-orders, balance and trades read paths are still Binance-only. Keys for KuCoin and MEXC cannot be checked for withdrawal permission by us, and the site has no login: **do not connect any exchange key until the nginx password is back (owner approves that shared-server change)**.
- **Settings & credentials.** `settings/SettingsController`: `GET/PUT/DELETE /api/settings/exchange`, `GET/PUT /api/settings/limits`, `GET /api/settings/usage` (`{spentTodayUsd, windowStart}` for the same `dailyWindowStart()` the guardrail uses), `GET /api/settings/audit`. `PUT exchange` validates the key against Binance *before* storing it (`ExchangeKeyValidator`: `GET /api/v3/account` + `/sapi/v1/account/apiRestrictions`), **rejects keys with withdrawals enabled** (422 `withdrawals_enabled`) and keys that can't trade, warns when the key isn't IP-restricted, encrypts with AES-256-GCM (`CredentialVault`, master key `ARB_MASTER_KEY`, 32 random bytes base64, server env only) into `arb_credentials`, then hot-swaps it into the strategy. The key/secret are never returned or logged; `CredentialsService.onModuleInit` reloads them on boot (and refuses them if the master key changed). A `baseUrl` field is rejected (400). Every order/credential/limit action is written to `arb_audit_log` (secrets redacted; the list shown to users masks the IP). Limits live in `arb_settings` and are **editable by anyone who can open the site** — a fat-finger guard, not abuse protection. Module graph: `Settings → Execution → SettingsCore` (no cycle).
- **Persistence.** `DatabaseService` wraps a `pg` Pool on `DATABASE_URL` and creates its `arb_*` tables idempotently on boot (orders, fills, pnl_reports, credentials, settings, audit_log). `query()` is best-effort for history; `queryStrict()` throws `DatabaseUnavailableError` and is used wherever a missing DB must stop the action. **Trading therefore needs Postgres**: with it down, no keys can be stored/loaded and orders return 503/409.
- **Auto-trade.** `auto-trade/AutoTradeService` is an informational spread evaluator only (the controller isn't even registered in its module). The former `executeArbTrade` methods were deleted: with one execution venue they could only ever create fake arbitrage (both legs hit the same Binance account).
- **Honest numbers.** Session stats come from `reporting/buildSessionStats` (ledger counts + realised PnL; no starting balance, no open positions). `PortfolioService` values live Binance balances with Binance public prices (`PriceService`); assets with no USDT market are listed in `unvaluedAssets`, never guessed, and each balance carries its own `valueUsd` (`null`, never `0`, when there is no market).
- **Two arbitrage calculators.** `quotes/ArbitrageService` feeds the dashboard. `arbitrage/ArbitrageEngine` (hard-coded 0.9985 net factor and 0.1% threshold) is separate and is consumed only by `ReportingService`. Don't assume a change to one affects the other.
- **Microstructure / Lead-Lag analytics (`src/app/microstructure/`, read-only, public data, no keys).** Four always-on public WebSocket feeds (`feeds.ts`, kept alive by `FeedConnection`: backoff with jitter, stale watchdog, per-venue keepalive): Binance `bookTicker`, OKX `bbo-tbt`, KuCoin `/market/ticker` (needs a token from `bullet-public`), MEXC `aggre.bookTicker` **protobuf** (its JSON channel is "Blocked"; read by `protobuf-lite.ts`, wrapper fields 1 channel, 3 symbol, 6 send time, 315 body with 1 bid, 2 bidqty, 3 ask, 4 askqty). Every update is stamped with OUR monotonic receive time (`tick.ts nowMs`), so venues share one clock; only price changes are stored, in per-venue ring buffers (`TickStore`, 400k ticks each). REST polling can never support a lead-lag claim (it measures the collection method, not the venues), which is why the older REST quotes are not used here. `leadlag.ts` puts each venue's mid on a time grid (last quote carried forward, 30 s stale limit), cross-correlates return series for every pair, and trusts a peak only when it stands out from the noise at far-away shifts (`peakToNoise`: >=8 high, >=5 moderate, >=3 low); `estimateDelays` then fits **one delay per venue to all pairs at once** (weighted least squares), because individual pair lags are noisy and non-transitive; leaders are the venues within the timing resolution of the earliest, so two venues that move together are both named ("Binance and OKX move first") and the answer does not flip between windows, and `fitErrorMs` reports how well the pairs agree. `follow-study.ts` replays "when the leader moves X bps within Y ms, trade the follower after your reaction time, hold, close" on the recorded ticks: spread paid on entry and exit, fee on both sides, positions never overlap, events whose exit is past the data are dropped, `executableHere` only when the follower is Binance. Endpoints `GET /api/analytics/{overview,series,follow}` validate every parameter (`query.ts`; an overview over more than 20,000 time steps is refused) and share a 1 s cache plus a global compute budget (8 uncached computations per second; beyond it the last result is served, or 429 `busy`), because the site is open and the server shared. Kill switch: `MICROSTRUCTURE_ENABLED=false`. Cost measured locally: about +120 MB RAM and about 3% of one core for the feeds alone. Facts learned on real data: KuCoin's ticker `time` is the last TRADE time, so it is never reported as feed latency (`exchangeTsMeans: 'trade'`); OKX's delivery latency varies a lot between sessions (quote age 19 ms to 165 ms), so the leader set can differ between sessions and from other network locations (delays are "as seen from this server"); typical gross follow edges are 0.3 to 1 bp against 5 to 10 bps taker fees, so the honest result is "followable but fees consume it" with a break-even fee near 0.5 bps per side. Pure logic is specced with ground truth (a series copied with a known delay must recover it; unrelated series must not claim a lead) and with real captured exchange frames.

### Frontend

Routes: `/` Overview (exactly four KPIs: best net spread, live venues, account value, Binance latency), `/market`, `/lead-lag`, `/trade`, `/account`, `/system`, `/settings`. `/dashboard/quotes` and `/system/settings` redirect (see `next.config.mjs`); the old `/risk` and `/analytics` pages and the old PnL, dual-leg, auto-trade and history views were deleted because their data was fiction (`/api/analytics/*` is the unrelated, real, read-only Lead-Lag API). Do not bring back a KPI whose source is not a live stream or the Binance account.

- **Shell.** `components/shell/AppShell` (sidebar, top bar, skip link) wraps every page from `app/layout.tsx` and starts the one market-stream subscription (`useMarketStream`). The top bar's key chip always shows which key is connected (last four characters), so the owner notices a swapped key. Below 900px the sidebar becomes an icon rail; labels stay in the DOM for screen readers.
- **Data.** Market data: SSE through `app/api/stream/[...path]` into `lib/stream-store.ts` (`useDashboardState` selectors must return stable references). Everything else: `hooks/use*.ts` built on `lib/use-resource.ts` (loads, polls, keeps the last good data when a refresh fails). There is **no client-side order or fill store**: tables render what the server returned, so nothing can drift or duplicate.
- **API proxy.** `app/api/{settings,execution,trades,portfolio,analytics}/[...path]/route.ts` all call `lib/backend-proxy.ts` (the `analytics` route exports GET only), which forwards only to those five allow-listed prefixes on `LATENCY_BACKEND_URL` (default `http://localhost:3000`), rejects `.`/`..`/slash segments (path traversal past the allow-list), forwards only `accept`, `content-type` and `x-real-ip` (nginx sets the real client IP for the audit log), and passes status and `{code, message, violations}` bodies through untouched. A new backend prefix is not reachable from the UI until it is added there.
- **Errors.** `lib/error-messages.ts` turns any thrown value into user text and never leaks stack traces; `isOutcomeUncertain` marks failures after which an order may still exist (network drop, `exchange_unconfirmed`, unclassified 5xx), and the Trade page then tells the user to check Binance before retrying instead of offering a blind retry.
- **Order flow.** `lib/ticket-flow.ts` is the reducer (idle, review, submitting, result; each step reachable only from the previous one). `lib/order-math.ts` `checkTicket` is the advisory mirror of the backend guardrails; a market order with no fresh Binance price (`lib/reference-price.ts`, 10s like the backend) is blocked at review. **The only call to `/api/trades/place` is `placeReviewedOrder` in `components/trade/OrderTicket.tsx`**, reached from the review dialog's confirm button and sending the values frozen when review opened.
- **Settings.** The API secret lives only in component state for the duration of the request and is cleared whether it succeeds or fails; it is never put in storage, URLs, toasts or logs. There is no base-URL, testnet or exchange-picker control anywhere.
- **Lead-Lag page** (`app/lead-lag/page.tsx` is a thin `Suspense` wrapper; `components/leadlag/LeadLagClient.tsx` owns the hooks and the **Simple | Pro** switch, kept in the address as `?view=`, so switching never refetches). **Simple is the default** (`SimpleView`, `WouldItPay`) because the owner found the full page too technical for a client: who moves first in one sentence plus the head-start ladder, one live 20 s chart, and "Would copying it make money?" in dollars for one round trip at $1,000, $10,000 or $100,000 and three fee levels, applied locally as net = gross minus two fees (`lib/plain-language.ts`, specced: 1 bp is $1 per $10,000; below 10 simulated trades or with no signal it shows no dollar figures and names no leader; a zero fee is flagged as a best case; venues whose feed resolution is 90 ms or more, i.e. MEXC, get a timing caveat mirroring the server's own rule). Never add a Simple claim the Pro view would not support. **Pro** (`ProView`) is the full analysis, top to bottom: the verdict ("Who moves first": plain-language headline, confidence, `Pairs agree within ±N ms`, and a lead ladder that places the leaders at zero and each follower at its delay), a live 20 s micro-trend scope (50 ms steps, event triangles from the Follow Lab's leader), the window chart (modes Moves / Price level / Gap to average / Spread, each with a table twin), the who-is-ahead-of-whom matrix and the lag-curve evidence for one pair, the per-pair evidence table, the **Follow Lab** (controls for leader, follower, move size, reaction time, hold and fee; verdict banner; gross, fees, net and break-even tiles; edge-by-holding-time curve; histogram of results; event log) and the feed-health table. Rules: every claim carries its uncertainty; "No signal" is a first-class result; a coarse feed (MEXC batches at 100 ms) is called out; only Binance-as-follower is marked executable. Charts are dependency-free SVG (`LineChart`, `BarChart`) following the dataviz rules: 2 px lines, markers with a 2 px surface ring, hairline solid grid, legend (clickable) plus end labels with leader lines, one crosshair tooltip for all series (values first), keyboard arrows, gaps instead of interpolation, "refetch keeps the frame" (the previous render stays at reduced opacity). Pure helpers with specs: `lib/chart-math.ts`, `lib/leadlag-format.ts` (sentences and the matrix), `lib/follow-form.ts`. The page keeps the resolution valid for the window (`binAllowed`).
- **Style.** Dark, flat, one accent, tokens in `app/global.css`; green/red mean buy/sell or gain/loss only. **Venue colours are the first four validated categorical slots (Binance blue, OKX orange, KuCoin aqua, MEXC yellow), fixed per venue app-wide**: run `validate_palette.js` from the dataviz skill before changing any chart palette (the old brand-style colours FAILED the lightness and chroma checks); the lag matrix uses one sequential blue ramp, never green/red. Icons only, through `components/ui/icons.ts`. `lib/no-emoji.spec.ts` scans every source file for emoji, arrows, pictographs and dingbats and fails the build of tests if one appears. Money goes through `fmtMoney`/`fmtSignedMoney`/`fmtFixed` in `lib/format.ts`, never an abbreviating formatter.
- **Fixture backend (dev only).** `arb-monitor-ui/dev/fixture-backend.mjs` serves fake JSON so every UI state can be seen without keys (banner on start, `x-fixture: true` on every response). It never contacts Binance and never places anything, and it is not built or deployed. It pipes `/api/stream`, `/api/latency` and `/api/analytics` to the real local backend, so the Lead-Lag page shows REAL market data even in fixture mode (all four feeds are reachable from a laptop; OKX's REST probe times out on some networks but its WebSocket works). Typical use: real backend on :3999 (`DATABASE_URL` pointing at a dead port, any `ARB_MASTER_KEY`), the fixture on :3997, and `LATENCY_BACKEND_URL=http://127.0.0.1:3997 npm run dev`. `curl -X POST :3997/__fixture/state -d '{"state":"disconnected"}'` flips the connection; size `0.123` triggers `exchange_unconfirmed`, `0.321` `exchange_not_connected`, `>= 1` `order_limits_exceeded`; API key `withdraw` / `bad` trigger the matching key rejections. Stop processes by PID (PowerShell `Stop-Process`, after confirming the name), never by image name.

## Conventions & Patterns

- All trades are **real exchange trades** — no mocks/stubs anywhere in the app (the only fake data in the repo is the dev-only `arb-monitor-ui/dev/fixture-backend.mjs` and the doubles inside `*.spec.ts`). Binance signed requests auto-inject `timestamp`/`recvWindow`; the auth circuit breaker pauses signed requests for 60s after HTTP 401 / `-2015` (calling `configure()` with new credentials resets it).
- **No endpoint is authenticated.** `UseGuards` is imported in the execution, portfolio and risk controllers but never applied, and `main.ts` enables CORS for every origin (the socket.io gateway uses `*` too). `POST /api/execution/place` submits real orders and `PUT /api/settings/exchange` replaces (or `DELETE` removes) the stored exchange credentials, so the API must never be reachable from an untrusted network. In production the only protection is loopback binding (`HOST=127.0.0.1`) plus per-IP rate limits; the nginx basic auth in front of `https://arbitary.vedpragya.com` was removed on the owner's instruction, so the site is open. See Deployment Layout.
- `src/app/config.ts` (`appConfig`) is the single typed source for tunables, each overridable by env var (`QUOTES_POLL_INTERVAL_MS`, `FEE_BPS_<EXCHANGE>`, `BASE_ASSET`/`QUOTE_ASSET`, …). Defaults: BTC/USDT, taker fee 10 bps (MEXC 5).
- Backend TypeScript is non-strict (`strict: false`); the Next app is `strict: true`.
- Store selectors must return stable references (no inline `.filter()` in `useSyncExternalStore` selectors) — see `lib/stream-store.ts` and `lib/trading-store.ts`.
