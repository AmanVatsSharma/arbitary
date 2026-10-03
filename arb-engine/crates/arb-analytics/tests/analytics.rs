use arb_analytics::*;

#[test]
fn analytics_net_pnl_aggregates() {
    let mut engine = AnalyticsEngine::new(std::time::Duration::from_secs(60));
    engine.record(PnlRow { ts: std::time::SystemTime::now(), realized: 10.0, unrealized: -2.0, fees: 1.0 });
    engine.record(PnlRow { ts: std::time::SystemTime::now(), realized: 5.0, unrealized: 0.0, fees: 0.5 });
    assert_eq!(engine.net_pnl(), 11.5);
}
