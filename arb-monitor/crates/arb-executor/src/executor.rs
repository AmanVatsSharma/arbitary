use std::time::Duration;
use thiserror::Error;
use crate::types::{OrderType, Side};

#[derive(Debug, Error)]
pub enum ExecError {
    #[error("rejected by exchange: {0}")]
    Rejected(String),
    #[error("rate limit hit: {0}")]
    RateLimited(String),
    #[error("insufficient balance")]
    InsufficientBalance,
    #[error("network: {0}")]
    Network(#[from] reqwest::Error),
}

pub type ExecResult<T> = Result<T, ExecError>;

#[derive(Debug, Clone)]
pub struct OrderRequest {
    pub exchange: String,
    pub symbol: String,
    pub side: Side,
    pub order_type: OrderType,
    pub qty: f64,
    pub limit_price: Option<f64>,
}

#[derive(Debug, Clone)]
pub struct OrderResult {
    pub exchange: String,
    pub order_id: String,
    pub filled_qty: f64,
    pub avg_price: f64,
}

#[async_trait::async_trait]
pub trait Executor: Send + Sync {
    async fn place(&self, req: OrderRequest) -> ExecResult<OrderResult>;
}

pub struct HttpExecutor {
    pub base_url: String,
    pub api_key: String,
    pub timeout: Duration,
}

impl HttpExecutor {
    pub fn new(base_url: impl Into<String>, api_key: impl Into<String>) -> Self {
        Self {
            base_url: base_url.into(),
            api_key: api_key.into(),
            timeout: Duration::from_secs(3),
        }
    }
}

#[async_trait::async_trait]
impl Executor for HttpExecutor {
    async fn place(&self, req: OrderRequest) -> ExecResult<OrderResult> {
        let client = reqwest::Client::builder()
            .timeout(self.timeout)
            .build()?;
        let payload = serde_json::json!({
            "symbol": req.symbol,
            "side": req.side,
            "type": req.order_type,
            "quantity": req.qty,
            "price": req.limit_price,
        });
        let res = client
            .post(format!("{}/api/v3/order", self.base_url))
            .header("X-MBX-APIKEY", &self.api_key)
            .json(&payload)
            .send()
            .await?;
        if !res.status().is_success() {
            return Err(ExecError::Rejected(res.status().to_string()));
        }
        let body: serde_json::Value = res.json().await?;
        Ok(OrderResult {
            exchange: req.exchange,
            order_id: body["orderId"].as_u64().unwrap_or(0).to_string(),
            filled_qty: body["executedQty"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0),
            avg_price: body["price"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0),
        })
    }
}
