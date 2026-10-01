use arb_core::OrderBook;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct ExchangeConfig {
    pub name: String,
    pub rest_url: String,
    pub ws_url: String,
}

#[derive(Debug)]
pub enum Event {
    Book(OrderBook),
    Trade(arb_core::Fill),
}
