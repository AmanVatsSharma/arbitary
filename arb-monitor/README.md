# arb-monitor — Cross-Exchange Arbitrage Monitor

Cross-exchange arbitrage monitor built with **NestJS** (backend), **Next.js** (frontend), and **Nx** monorepo tooling. Detects pricing inefficiencies across Binance, OKX, KuCoin, and MEXC, then optionally executes market orders to capture the spread.

## Architecture

```
apps/
  arb-monitor/           # NestJS backend
    src/app/
      exchange/          # REST probes for Binance/OKX/KuCoin/MEXC tickers + latency
      arbitrage/         # 2s polling loop, spread detection, SSE stream
      portfolio/         # balances + net-worth across exchanges
      risk/              # RiskLimits enforcement + trade scoring
      execution/         # simulated taker fills with configurable latency
      auto-trade/        # configurable auto-trader (paper + live modes)
      reports/           # TradeReport + SessionStats aggregator
  arb-monitor-e2e/       # Playwright E2E (stub)
  arb-monitor-ui/        # Next.js frontend
    src/app/
      dashboard/         # opportunity matrix + latency ranking
      trade/             # order panel + dual-leg detail
      risk/              # risk limits panel
      system/            # settings + system status
      analytics/         # opportunity logs + net-pct chart
libs/
  shared-types/          # TypeScript types shared between backend + frontend
```

## Prerequisites

- Node.js >= 20
- npm >= 9

## Quick start

```bash
npm install
npm run build -- --projects arb-monitor,shared-types
npm run start arb-monitor
```

Frontend:

```bash
cd arb-monitor-ui
npm install
npm run dev
```

## Key endpoints

| Method | Path | Description |
|--------|------|-------------|
| GET | `/arbitrage/opportunities` | Current arbitrage snapshot |
| GET | `/arbitrage/stream` | SSE stream (2s cadence) |
| GET | `/exchange/tickers` | Cross-exchange ticker snapshot |
| GET | `/exchange/probes` | Latency probe history |
| GET | `/exchange/probes/latest` | Latest latency metrics |
| GET | `/portfolio/summary` | Net worth across exchanges |
| GET | `/risk/limits` | Active risk limits |
| GET | `/reports/trade` | Trade report |
| GET | `/reports/session` | Session stats |
| POST | `/execute` | Place order (simulated) |
| POST | `/execute/cancel/:orderId` | Cancel order |
| GET | `/auto-trade/config` | Auto-trader config |
| POST | `/auto-trade/start` | Start auto-trader |
| POST | `/auto-trade/stop` | Stop auto-trader |

## Environment

| Variable | Default | Description |
|----------|---------|-------------|
| `PORT` | 3000 | NestJS listen port |
| `BINANCE_API_KEY` | - | Binance API key |
| `BINANCE_API_SECRET` | - | Binance API secret |
| `OKX_API_KEY` | - | OKX API key |
| `OKX_API_SECRET` | - | OKX API secret |

Set in `.env` (gitignored).

## Development

```bash
npm run build -- --projects arb-monitor,shared-types
npm run test -- --projects arb-monitor
npm run lint -- --projects arb-monitor
```

Docker:

```bash
docker build -t arb-monitor .
docker run -p 3000:3000 arb-monitor
```

## License

Private — all rights reserved.
