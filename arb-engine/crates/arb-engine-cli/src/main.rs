use arb_engine::{Engine, EngineConfig};
use tracing_subscriber::{layer::SubscriberExt, util::SubscriberInitExt};

#[tokio::main]
async fn main() -> anyhow::Result<()> {
    tracing_subscriber::registry().with(tracing_subscriber::EnvFilter::from_default_env()).with(tracing_subscriber::fmt::layer()).init();

    let engine = Engine::new(EngineConfig::default());
    loop {
        tracing::info!("tick");
        engine.tick().await;
        tokio::time::sleep(std::time::Duration::from_millis(200)).await;
    }
}
