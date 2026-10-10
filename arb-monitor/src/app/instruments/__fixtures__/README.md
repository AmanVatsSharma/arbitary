# Fixtures for the instruments parsers

Binance, MEXC and KuCoin files are trimmed copies of the real public responses captured from the dev machine on
2026-10-10 (endpoints and sizes are in `docs/superpowers/specs/2026-10-10-instruments-and-charts-design.md`).
Rows marked `"__synthetic": true` are hand-added edge cases (a halted symbol, a zero price, a crossed book) because the
captures happened to contain none for USDT symbols; every other row is untouched except for dropped fields.

The two `okx-*.json` files are **hand-built from CCXT's OKX parser** (`bidPx`, `askPx`, `volCcy24h`, `instId`, `state`):
okx.com was unreachable from the dev machine (both calls timed out). Treat OKX as unverified until it has been read
once from the server.
