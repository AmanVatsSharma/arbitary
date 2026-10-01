# Arb Engine

Async cross-exchange arbitrage execution engine.

## Layout

```
crates/
  arb-core     — types + domain
  arb-engine   — orchestration loop
  arb-risk     — PnL, exposure, limits
  arb-feeds    — exchange connectivity
  arb-matcher  — opp discovery
  arb-api      — REST gRPC surface
  arb-analytics— PnL + throughput stats
  arb-db       — event + position store
  arb-config   — env + secrets config
```

## Getting Started

```bash
cargo build --workspace
cargo test --workspace
```
