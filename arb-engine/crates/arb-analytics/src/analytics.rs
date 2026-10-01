use std::time::{Duration, SystemTime};
use serde::Serialize;

#[derive(Debug, Clone, Serialize)]
pub struct PnlRow {
    pub ts: SystemTime,
    pub realized: f64,
    pub unrealized: f64,
    pub fees: f64,
}

#[derive(Debug, Clone)]
pub struct AnalyticsEngine {
    pub window: Duration,
    pub history: Vec<PnlRow>,
}

impl AnalyticsEngine {
    pub fn new(window: Duration) -> Self {
        Self { window, history: vec![] }
    }

    pub fn record(&mut self, row: PnlRow) {
        self.history.push(row);
    }

    pub fn net_pnl(&self) -> f64 {
        self.history.iter().map(|r| r.realized + r.unrealized - r.fees).sum()
    }
}
