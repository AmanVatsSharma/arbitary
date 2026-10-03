use std::time::Duration;
use arb_daemon::Daemon;
use arb_core::bridge::{BridgeConfig, BridgeWorker};
use arb_core::OpportunityParams;

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::fmt::init();

    let cfg = BridgeConfig {
        buy_exchange: std::env::var("BUY_EXCHANGE").unwrap_or_else(|_| "okx".into()),
        buy_url: std::env::var("BUY_URL").unwrap_or_else(|_| "https://www.okx.com".into()),
        buy_key: std::env::var("BUY_KEY").unwrap_or_default(),
        sell_exchange: std::env::var("SELL_EXCHANGE").unwrap_or_else(|_| "binance".into()),
        sell_url: std::env::var("SELL_URL").unwrap_or_else(|_| "https://api.binance.com".into()),
        sell_key: std::env::var("SELL_KEY").unwrap_or_default(),
        symbol: std::env::var("SYMBOL").unwrap_or_else(|_| "BTCUSDT".into()),
        params: OpportunityParams::new(10.0, 10.0, 0.5),
    };

    let worker = BridgeWorker::new(cfg, 5_000.0, true);
    let daemon = Daemon::new(worker, 1_000);
    daemon.run().await
}
