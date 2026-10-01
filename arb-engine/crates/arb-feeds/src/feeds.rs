use std::time::Duration;
use anyhow::Result;

#[derive(Debug, Clone)]
pub struct MarketDepth {
    pub symbol: String,
    pub bids: Vec<(f64, f64)>,
    pub asks: Vec<(f64, f64)>,
    pub ts_ms: i64,
}

#[derive(Debug, Clone)]
pub struct FeedSource {
    pub name: String,
    pub url: String,
    pub ws_url: String,
    pub symbols: Vec<String>,
}

impl FeedSource {
    pub fn new(name: impl Into<String>, url: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            url: url.into(),
            ws_url: String::new(),
            symbols: vec![],
        }
    }
}

#[derive(Debug)]
pub struct FeedEngine {
    pub sources: Vec<FeedSource>,
    pub reconcile_interval: Duration,
}

impl FeedEngine {
    pub fn new(sources: Vec<FeedSource>, reconcile_interval: Duration) -> Self {
        Self { sources, reconcile_interval }
    }

    pub async fn subscribe(&self, _symbol: &str) -> Result<()> {
        // placeholder: subscribe via websocket, rehydrate via REST if needed.
        Ok(())
    }

    pub async fn reconcile(&self) -> Result<()> {
        // placeholder: cross-source comparison for stale / inconsistent prices.
        Ok(())
    }
}
