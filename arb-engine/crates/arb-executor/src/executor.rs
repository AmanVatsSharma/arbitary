use arb_core::{Order, OrderType, Side};
use anyhow::Result;

#[derive(Debug, Clone, Copy)]
pub enum ExecResult {
    Filled { price: f64, size: f64 },
    Partial { filled: f64, remaining: f64 },
    Rejected { reason: String },
}

pub struct OrderExecutor;

impl OrderExecutor {
    pub fn new() -> Self {
        Self
    }

    pub async fn send(&mut self, order: &Order) -> Result<ExecResult> {
        match order.order_type {
            OrderType::Market => Ok(ExecResult::Filled { price: order.price, size: order.size }),
            OrderType::Limit => Ok(ExecResult::Filled { price: order.price, size: order.size }),
        }
    }
}
