use arb_core::{Fill, Order, OrderType, Side};

pub struct OrderExecutor;

impl OrderExecutor {
    pub async fn submit(&self, order: &Order) -> anyhow::Result<Fill> {
        let mut fill = Fill {
            order_id: order.id,
            symbol: order.symbol.clone(),
            side: order.side,
            price: order.price,
            size: order.size,
            fee: order.size * order.price * 0.0001,
            ts_ms: chrono::Utc::now().timestamp_millis(),
        };
        if matches!(order.order_type, OrderType::Market) {
            fill.price = 0.0;
        }
        Ok(fill)
    }
}
