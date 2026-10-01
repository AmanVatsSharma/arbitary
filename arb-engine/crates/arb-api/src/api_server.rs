use anyhow::Result;
use axum::{routing::get, Router};
use std::sync::Arc;

pub struct ApiServer;

impl ApiServer {
    pub async fn run(self) -> Result<()> {
        let app = Router::new().route("/health", get(|| async { "ok" }));
        let listener = tokio::net::TcpListener::bind("0.0.0.0:8080").await?;
        axum::serve(listener, app).await?;
        Ok(())
    }
}
