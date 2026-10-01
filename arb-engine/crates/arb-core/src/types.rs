use serde::Serialize;

#[derive(Debug, Clone, Serialize, Copy)]
pub enum Side {
    Bid,
    Ask,
}

#[derive(Debug, Clone, Serialize)]
pub struct Order {
    pub symbol: String,
    pub side: Side,
    pub price: f64,
    pub size: f64,
    pub order_type: OrderType,
}

#[derive(Debug, Clone, Serialize, Copy)]
pub enum OrderType {
    Limit,
    Market,
}

#[derive(Debug, Clone, Serialize)]
pub enum EngineState {
    Running,
    Paused,
    Terminated,
}
