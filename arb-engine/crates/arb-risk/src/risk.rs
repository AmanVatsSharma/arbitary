use std::collections::HashMap;
use std::sync::Arc;
use tokio::sync::RwLock;

#[derive(Debug, Clone)]
pub struct Position {
    pub symbol: String,
    pub side: crate::core::types::Side,
    pub size: f64,
    pub avg_entry: f64,
    pub unrealized_pnl: f64,
}

impl Position {
    pub fn mark_to_market(&mut self, price: f64) {
        let sign = match self.side {
            crate::core::types::Side::Bid => 1.0,
            crate::core::types::Side::Ask => -1.0,
        };
        self.unrealized_pnl = sign * self.size * (price - self.avg_entry);
    }
}

#[derive(Debug, Clone)]
pub struct RiskConfig {
    pub max_drawdown_pct: f64,
    pub max_position_usd: f64,
}

impl Default for RiskConfig {
    fn default() -> Self {
        Self { max_drawdown_pct: 0.05, max_position_usd: 20_000.0 }
    }
}

#[derive(Debug, Clone)]
pub struct RiskEngine {
    pub positions: Arc<RwLock<HashMap<String, Position>>>,
    pub config: RiskConfig,
}

impl RiskEngine {
    pub fn new(config: RiskConfig) -> Self {
        Self { positions: Arc::new(RwLock::new(HashMap::new())), config }
    }

    pub async fn update_position(&self, pos: Position) {
        self.positions.write().await.insert(pos.symbol.clone(), pos);
    }

    pub async fn exposure_usd(&self) -> f64 {
        self.positions.read().await.values().map(|p| p.size * p.avg_entry).sum()
    }
}
