use anyhow::Result;
use arb_core::*;
use arb_risk::*;
use arb_feeds::*;
use arb_matcher::*;
use std::sync::Arc;
use tokio::sync::RwLock;

pub struct Engine {
    pub state: EngineState,
    pub risk: RiskEngine,
    pub feeds: FeedEngine,
    pub matcher: ArbMatcher,
}

impl Engine {
    pub fn new(cfg: EngineConfig) -> Self {
        Self {
            state: EngineState::Running,
            risk: RiskEngine::new(RiskConfig::default()),
            feeds: FeedEngine::new(cfg.sources.clone(), cfg.poll_interval),
            matcher: ArbMatcher::new(MatcherConfig::default()),
        }
    }

    pub async fn step(&mut self) -> Result<()> {
        let books = self.feeds.fetch_all().await;
        if let Some(opp) = self.matcher.check(books).await {
            self.risk.verify(&opp)?;
            self.risk.update_position(opp.position.clone()).await;
        }
        Ok(())
    }

    pub async fn run(mut self) -> Result<()> {
        loop {
            self.step().await?;
            tokio::time::sleep(self.feeds.poll_interval).await;
        }
    }
}
