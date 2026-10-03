use arb_engine::*;

#[tokio::test]
async fn engine_starts_running() {
    let engine = Engine::new(EngineConfig::default());
    let state = *engine.state.read().await;
    assert!(matches!(state, EngineState::Running));
}

#[tokio::test]
async fn engine_tick_logs_running() {
    let mut engine = Engine::new(EngineConfig::default());
    engine.tick().await;
}
