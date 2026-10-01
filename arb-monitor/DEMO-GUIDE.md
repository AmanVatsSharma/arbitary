# ArbMonitor — Client Demo Guide

Everything you need to run the demo, walk a client through it, and answer their questions.

---

## 1. Running it (production mode — use this for demos)

### One-click (recommended)

- **`start-demo.bat`** — double-click. Frees the ports, starts backend + dashboard, opens the browser at http://localhost:4200/. Logs go to `logs\backend.log` and `logs\frontend.log`.
- **`stop-demo.bat`** — double-click to stop both servers.

### Manual (if you prefer terminals)

```bash
# From the repo root (arb-monitor/)

# 1. Build both apps (only needed after code changes)
npx nx build arb-monitor
npx nx build apps

# 2. Terminal 1 — backend (port 3000)
node dist/apps/arb-monitor/main.js

# 3. Terminal 2 — dashboard (port 4200)
npx nx start apps --port=4200
```

### For the kill/recover demo trick
Run the backend in its **own visible terminal** (manual way) so you can Ctrl+C it on purpose — `start-demo.bat` hides the windows (use `stop-demo.bat`, then start backend manually in a terminal to perform the trick, restart with the same command when the pill turns amber).

**Pre-demo checklist (2 minutes before the client joins):**
1. Open http://localhost:4200/ — top bar shows `FEED LIVE` + `LIVE` (green)
2. KPI strip shows numbers (not "Collecting quotes…")
3. "Cross-Exchange Quotes" shows **3/4 live** (Binance, KuCoin, MEXC)
4. Best Net % chart has a line drawn

**If port 3000 or 4200 is stuck** (zombie process from an earlier run):
```bash
netstat -ano | grep -E ":(3000|4200).*LISTENING"   # find PID
taskkill /F /PID <pid>
```

---

## 2. The 5-minute demo script

### Opening line (30 sec)
> "This is a live cross-exchange arbitrage terminal. It tracks the same trading pair — Bitcoin/USDT — on four exchanges at once, and shows you in real time where you could buy on one venue and sell on another for a profit, after fees. Everything you see is streaming — no refresh, no polling."

### Stop 1 — KPI strip (top row)
> "At a glance: the best net edge right now, how many routes are profitable, how many venues are live, and how fresh the data is — notice the data age is in **milliseconds**."

- Point at **"freshest XXms old"** — this is the speed story.

### Stop 2 — Top Arbitrage Opportunity (hero panel)
> "This is the single best route right now: buy on this venue at this ask, sell on that venue at this bid. The big number is net profit after exchange fees on both legs. We never show a fake opportunity — when fees eat the spread, it honestly says NO NET EDGE."

- The **path RTT** on each leg = how fast that venue's trading API responds — the execution-speed story.

### Stop 3 — All Routes Ranked (main table)
> "Every buy/sell combination across venues, ranked best first: gross spread, net spread after fees, profit per Bitcoin, execution path latency per leg, data freshness, and session statistics for each route."

### Stop 4 — Route Matrix (heatmap)
> "The same information as a heatmap — green cells are profitable routes, red are not. One glance tells you where the money is."

### Stop 5 — Cross-Exchange Quotes table
> "Side-by-side prices: best bid and ask across venues (starred), spread in basis points, and **Δ vs reference** — how much each venue's price deviates from Binance. This deviation IS the arbitrage signal."

### Stop 6 — Detected Edges log
> "The system logs every moment a route clears all fees. On volatile days this list fills up — each entry is a potential trade with timestamps and prices for audit."

### Stop 7 — Venue Data Latency (bottom)
> "And because speed decides who wins arbitrage, we continuously measure every venue's data latency — average, p95, jitter, uptime — with live sparklines. The fastest venue gets the FASTEST badge."

### The showstopper — kill the backend (do this live!)
1. Close the backend terminal (Ctrl+C) — **don't touch the browser**
2. Status flips to **RECONNECTING** (amber) within seconds
3. Restart the backend: `node dist/apps/arb-monitor/main.js`
4. Within ~30s it flips back to **LIVE** and data resumes — zero page refreshes

> "The system self-heals. Network drops, exchange outages, restarts — the terminal detects, reconnects with smart backoff, and resumes. This is built for 24/7 operation."

---

## 3. The tech story (for technical clients)

| Claim | How it's built |
|---|---|
| Real-time, not polling | Server-Sent Events push over one persistent HTTP stream; data arrives the millisecond it's computed |
| Freshest possible data | Persistent Binance WebSocket (ticker/depth/trades); other venues polled in parallel every 2s |
| Honest numbers | Net spreads computed after per-exchange taker fees; quotes older than 6s are excluded entirely |
| Resilience | Auto-reconnect with exponential backoff + jitter, staleness watchdogs on both server and client, REST fallback when a WebSocket drops, automatic recovery — all verified live |
| Enterprise hygiene | Health endpoint (`/api/health`) for k8s/ops, graceful shutdown, CORS, typed contracts end-to-end, 26 automated unit tests + e2e tests, zero heavy dependencies |
| Fast UI | High-frequency updates are micro-batched; only panels whose data changed re-render; works even in background browser tabs |

---

## 4. Likely client questions — and honest answers

**Q: Why does it say "NO NET EDGE"? Is it broken?**
> "No — that's the product being honest. BTC/USDT spreads across major exchanges are usually 1–5 cents, and fees on both legs cost ~0.2%. Real edges appear during volatility — news spikes, liquidations, regional price differences. The terminal's job is to catch them the moment they appear, which is why the Detected Edges log and session stats exist."

**Q: Why is OKX showing no quote?**
> "OKX's API is unreachable from this network/region (geo-restriction). The system correctly marks it down instead of showing stale prices — that's the reliability story. On a server in a supported region it connects automatically."

**Q: Can it place the trades?**
> "Not yet — this is the monitoring layer. Execution needs API keys per account, which is the natural next phase: real order-placement latency measurement, one-click route execution, position tracking. The architecture is already built for it." (see CLAUDE.md roadmap)

**Q: What's 'Order-Path RTT'?**
> "Round-trip time to each venue's trading API — the best proxy for order placement speed without authenticated access. With API keys we measure actual signed-order latency."

**Q: Can it track other coins?**
> "Yes — any pair, one environment variable (`BASE_ASSET`/`QUOTE_ASSET`, e.g. ETH/USDT, SOL/USDT). Fees per exchange are configurable too."

**Q: How do we know the numbers are right?**
> "Fee defaults are the exchanges' published taker fees (0.10% Binance/OKX/KuCoin, 0.05% MEXC) and configurable. The math is covered by automated unit tests, including fee application and stale-price exclusion."

**Q: What about alerts?**
> "Roadmap item: webhook/Telegram alerts when the Detected Edges log fires. The event stream that powers the on-screen log is already there — alerts are a small addition."

---

## 5. Customization knobs (all in `.env`, defaults in `config.ts`)

| Variable | Default | What it does |
|---|---|---|
| `BASE_ASSET` / `QUOTE_ASSET` | BTC / USDT | The tracked pair |
| `QUOTES_POLL_INTERVAL_MS` | 2000 | Venue scan cadence |
| `QUOTE_STALE_AFTER_MS` | 6000 | Age at which a quote is excluded |
| `FEE_BPS_BINANCE` etc. | 10 / 10 / 10 / 5 | Taker fee per venue (1bp = 0.01%) |
| `LATENCY_CHECK_INTERVAL_MS` | 10000 | Venue latency probe cadence |

---

## 6. Roadmap (upsell conversation)

**Phase 2 — Execution:** API-key accounts per exchange, real order latency, one-click route execution, position/P&L tracking.
**Phase 3 — Scale:** WebSockets for all venues (sub-second everywhere), alerting (Telegram/webhooks), more pairs scanned simultaneously, historical edge analytics, multi-user accounts.

---

## 7. Important disclaimers (say these)

- Monitoring tool — does **not** execute trades yet
- Order-path RTT is an **estimate** (true order latency needs API keys)
- Not financial advice; spreads shown are informational
