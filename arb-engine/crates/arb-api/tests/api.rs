use arb_api::*;

#[tokio::test]
async fn api_health_returns_ok() {
    let server = ApiServer::new(ApiState { engine: Engine::new(EngineConfig::default()) });
    // would require running server, placeholder
}
