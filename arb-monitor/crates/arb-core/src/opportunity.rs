use std::time::{SystemTime, UNIX_EPOCH};
use crate::types::{Opportunity, OrderbookSnapshot};

#[derive(Debug, Clone, Copy)]
pub struct OpportunityParams {
    pub buy_fee_bps: f64,
    pub sell_fee_bps: f64,
    pub confidence_floor: f64,
}

impl Default for OpportunityParams {
    fn default() -> Self {
        Self {
            buy_fee_bps: 10.0,
            sell_fee_bps: 10.0,
            confidence_floor: 0.5,
        }
    }
}

impl OpportunityParams {
    pub fn new(buy_fee_bps: f64, sell_fee_bps: f64, confidence_floor: f64) -> Self {
        Self {
            buy_fee_bps,
            sell_fee_bps,
            confidence_floor,
        }
    }
}

pub fn detect(
    params: &OpportunityParams,
    buy: &OrderbookSnapshot,
    sell: &OrderbookSnapshot,
) -> Option<Opportunity> {
    if buy.exchange == sell.exchange || buy.symbol != sell.symbol {
        return None;
    }
    let ask = buy.asks.first()?.price;
    let bid = sell.bids.first()?.price;
    if ask >= bid {
        return None;
    }
    let gross_spread = bid - ask;
    let fees_total = (params.buy_fee_bps + params.sell_fee_bps) / 10_000.0 * ask;
    let net = gross_spread - fees_total;
    if net <= 0.0 {
        return None;
    }
    let confidence = ((gross_spread / ask) * 100.0).min(1.0).max(0.0);
    if confidence < params.confidence_floor {
        return None;
    }
    let now = SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .ok()?
        .as_millis() as i64;
    Some(Opportunity {
        id: format!(
            "{}:{}:{}:{}",
            now,
            buy.exchange,
            sell.exchange,
            buy.symbol
        ),
        symbol: buy.symbol.clone(),
        exchange_buy: buy.exchange.clone(),
        exchange_sell: sell.exchange.clone(),
        buy_price: ask,
        sell_price: bid,
        gross_spread,
        fees_total,
        net_profit: net,
        confidence,
        opened_at_ms: now,
    })
}
