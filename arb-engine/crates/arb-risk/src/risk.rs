use arb_core::*;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct Position {
    pub symbol: String,
    pub side: Side,
    pub size: f64,
    pub avg_entry: f64,
    pub unrealized_pnl: f64,
}

#[derive(Debug, Clone, Deserialize)]
pub struct PnL {
    pub total: f64,
    pub realized: f64,
    pub unrealized: f64,
}

pub struct RiskEngine {
    pub limit: f64,
}

impl RiskEngine {
    pub fn new(limit: f64) -> Self {
        Self { limit }
    }

    pub fn verify(&self, opp: &Opportunity) -> anyhow::Result<()> {
        if opp.net_profit < self.limit {
            anyhow::bail!("net profit {} below limit {}", opp.net_profit, self.limit);
        }
        Ok(())
    }
}
