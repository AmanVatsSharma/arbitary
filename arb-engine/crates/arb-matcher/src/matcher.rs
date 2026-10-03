use arb_core::*;

#[derive(Debug, Clone)]
pub struct Opportunity {
    pub symbol: String,
    pub buy: OrderBookEntry,
    pub sell: OrderBookEntry,
    pub net_profit: f64,
    pub position: Position,
}

#[derive(Debug, Clone)]
pub struct OrderBookEntry {
    pub exchange: String,
    pub price: f64,
    pub size: f64,
}

pub struct MatcherConfig {
    pub min_profit: f64,
}

impl Default for MatcherConfig {
    fn default() -> Self {
        Self { min_profit: 0.0 }
    }
}
