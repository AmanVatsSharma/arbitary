use crate::core::types::Side;
use crate::core::opportunity::Opportunity;

#[derive(Debug, Clone)]
pub struct FillProposal {
    pub opportunity: Opportunity,
    pub buy_size: f64,
    pub sell_size: f64,
    pub route_buy: FillRoute,
    pub route_sell: FillRoute,
}

#[derive(Debug, Clone)]
pub struct FillRoute {
    pub exchange: String,
    pub limit: f64,
    pub expected_qty: f64,
}

impl FillProposal {
    pub fn new(
        opportunity: Opportunity,
        buy_size: f64,
        sell_size: f64,
        route_buy: FillRoute,
        route_sell: FillRoute,
    ) -> Self {
        Self { opportunity, buy_size, sell_size, route_buy, route_sell }
    }

    pub fn notional(&self) -> f64 {
        self.buy_size * self.route_buy.limit
    }
}
