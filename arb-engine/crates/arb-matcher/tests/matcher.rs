use arb_matcher::*;

#[tokio::test]
async fn matcher_emits_opportunity() {
    let matcher = ArbMatcher::new(MatcherConfig::default());
    let opp = matcher.check(vec![OrderBook::fixture_bid("BTCUSDT", 50_100.0, 1.0), OrderBook::fixture_ask("BTCUSDT", 49_900.0, 1.0)]).await;
    assert!(opp.is_some());
}
