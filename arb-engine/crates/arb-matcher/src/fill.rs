pub struct FillEngine;

impl FillEngine {
    pub fn expected_fill(&self, order: &Order, book: &OrderBook) -> f64 {
        order.size.min(book.asks.first().map(|(_, s)| *s).unwrap_or(0.0))
    }
}
