use std::time::{Duration, SystemTime};
use crate::types::{OrderbookLevel, OrderbookSnapshot};

#[derive(Debug, Clone)]
pub struct LevelWithAge {
    pub level: OrderbookLevel,
    pub stale_after: Duration,
}

impl LevelWithAge {
    pub fn is_stale(&self) -> bool {
        SystemTime::now()
            .duration_since(SystemTime::UNIX_EPOCH)
            .map(|now| now > self.stale_after)
            .unwrap_or(true)
    }
}

pub fn best_bid(snapshot: &OrderbookSnapshot) -> Option<OrderbookLevel> {
    snapshot.bids.first().cloned()
}

pub fn best_ask(snapshot: &OrderbookSnapshot) -> Option<OrderbookLevel> {
    snapshot.asks.first().cloned()
}

pub fn mid_price(snapshot: &OrderbookSnapshot) -> Option<f64> {
    let bid = best_bid(snapshot)?.price;
    let ask = best_ask(snapshot)?.price;
    Some((bid + ask) / 2.0)
}
