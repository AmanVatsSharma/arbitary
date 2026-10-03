# Changelog

## [0.1.0] - 2026-10-02

### Added
- Workspace layout with 9 crates (core, engine, risk, feeds, matcher, api, analytics, db, config)
- Cross-exchange arb engine, PnL tracking, orderbook matcher
- REST API (axum), analytics engine, event store (SQLite)
- Gateway abstraction, executor, monitor, config loader
- CI via GitHub Actions (fmt, clippy, test)
