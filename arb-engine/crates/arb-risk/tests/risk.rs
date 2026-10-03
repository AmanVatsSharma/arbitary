use arb_risk::*;

#[tokio::test]
async fn risk_engine_tracks_exposure() {
    let engine = RiskEngine::new(RiskConfig::default());
    engine.update_position(Position { symbol: "BTCUSDT".into(), side: Side::Bid, size: 1.0, avg_entry: 50_000.0, unrealized_pnl: 0.0 }).await;
    let exposure = engine.exposure_usd().await;
    assert_eq!(exposure, 50_000.0);
}
