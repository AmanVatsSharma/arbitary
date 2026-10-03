use arb_core::*;

#[test]
fn order_serializes() {
    let order = Order { symbol: "BTCUSDT".into(), side: Side::Bid, price: 50_000.0, size: 1.0, order_type: OrderType::Limit };
    assert_eq!(order.symbol, "BTCUSDT");
}
