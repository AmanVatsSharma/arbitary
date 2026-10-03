use anyhow::Result;
use tokio::time::{interval, Duration};

use arb_core::*;
use arb_feeds::{Event, ExchangeConfig, Gateway};
use arb_matcher::{ArbMatcher, MatcherConfig};

pub struct Engine {
    cfg: EngineConfig,
}

impl Engine {
    pub fn new(cfg: EngineConfig) -> Self {
        Self { cfg }
    }

    pub async fn run(self) -> Result<()> {
        let mut ticker = interval(Duration::from_millis(self.cfg.poll_interval_ms));
        loop {
            ticker.tick().await;
        }
    }
}
