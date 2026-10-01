use arb_core::*;

#[derive(Debug, Clone)]
pub struct OrderBook {
    pub symbol: String,
    pub bids: Vec<(f64, f64)>,
    pub asks: Vec<(f64, f64)>,
}

impl OrderBook {
    pub fn fixture_bid(symbol: &str, price: f64, size: f64) -> Self {
        Self { symbol: symbol.into(), bids: vec![(price, size)], asks: vec![] }
    }

    pub fn fixture_ask(symbol: &str, price: f64, size: f64) -> Self {
        Self { symbol: symbol.into(), bids: vec![], asks: vec![(price, size)] }
    }
}
