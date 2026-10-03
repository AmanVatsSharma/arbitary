#[cfg(test)]
mod tests {
    use crate::OrderBook;

    #[test]
    fn best_bid_on_single_level() {
        let ob = OrderBook {
            symbol: "BTCUSDT".into(),
            bids: vec![(100.0, 1.0)],
            asks: vec![],
            ts_ms: 0,
        };
        assert!(ob.best_bid().is_some());
    }

    #[test]
    fn best_ask_on_single_level() {
        let ob = OrderBook {
            symbol: "BTCUSDT".into(),
            bids: vec![],
            asks: vec![(101.0, 1.0)],
            ts_ms: 0,
        };
        assert!(ob.best_ask().is_some());
    }
}
