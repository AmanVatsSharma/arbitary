use std::time::Duration;
use tokio::time::interval;
use tracing::{error, info};
use arb_core::bridge::BridgeWorker;

pub struct Daemon {
    pub worker: BridgeWorker,
    pub interval_ms: u64,
}

impl Daemon {
    pub fn new(worker: BridgeWorker, interval_ms: u64) -> Self {
        Self { worker, interval_ms }
    }

    pub async fn run(self) -> anyhow::Result<()> {
        let mut ticker = interval(Duration::from_millis(self.interval_ms));
        info!("daemon started for symbol={}", self.worker.config.symbol);
        loop {
            ticker.tick().await;
            if let Err(err) = self.worker.tick().await {
                error!("tick failed: {err}");
            }
        }
    }
}
