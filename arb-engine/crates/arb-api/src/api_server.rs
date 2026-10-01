use axum::{
    routing::{get, post},
    Router, Server,
};
use std::sync::Arc;
use tokio::sync::RwLock;
use tracing::info;

pub struct ApiServer {
    pub state: Arc<RwLock<ApiState>>,
}

#[derive(Clone)]
pub struct ApiState {
    pub engine: crate::engine::Engine,
}

impl ApiServer {
    pub fn new(state: ApiState) -> Self {
        Self { state: Arc::new(RwLock::new(state)) }
    }

    pub async fn listen(self, addr: &str) -> anyhow::Result<()> {
        let app = Router::new()
            .route("/health", get(|| async { "ok" }))
            .route("/orders", post(|_| async { "accepted" }));

        Server::bind(&addr.parse()?)
            .serve(app.into_make_service())
            .await?;
        Ok(())
    }
}
