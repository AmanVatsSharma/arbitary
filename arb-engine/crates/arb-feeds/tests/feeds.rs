use arb_feeds::*;

#[tokio::test]
async fn feeds_empty_starts() {
    let engine = FeedEngine::new(vec![], Duration::from_secs(10));
    assert!(engine.sources.is_empty());
}
