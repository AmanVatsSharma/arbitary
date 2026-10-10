# Fixtures for the market-data parsers

The `binance-*`, `mexc-*` and `kucoin-*` files are real public responses captured from the dev machine on 2026-10-10
(a few rows each, nothing edited). Facts they pin down: KuCoin candles are `[time(s), open, CLOSE, HIGH, LOW, vol,
turnover]` newest first; KuCoin trades are oldest first with nanosecond times; MEXC trades have `id: null`.

The `okx-*` files are **hand-built from OKX's documented response shapes** (okx.com was unreachable from the dev
machine). Treat OKX as unverified until it has been read once from the server.
