use arb_core::*;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct OrderBook {
    pub symbol: String,
    pub bids: Vec<(f64, f64)>,
    pub asks: Vec<(f64, f64)>,
    pub ts_ms: i64,
}

impl OrderBook {
    pub fn best_bid(&self) -> Option<(&f64, &f64)> {
        self.bids.first()
    }
    pub fn best_ask(&self) -> Option<(&f64, &f64)> {
        self.asks.first()
    }
}
