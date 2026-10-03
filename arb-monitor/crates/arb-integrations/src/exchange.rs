use std::time::Duration;
use serde::Deserialize;
use reqwest::Client;
use tracing::instrument;

#[derive(Debug, Clone, Deserialize)]
pub struct Ticker {
    pub symbol: String,
    pub price: f64,
    pub ts: i64,
}

#[derive(Debug, Clone)]
pub struct ExchangeConnector {
    pub name: String,
    pub base_url: String,
    pub client: Client,
    pub cache_ttl: Duration,
}

impl ExchangeConnector {
    pub fn new(name: impl Into<String>, base_url: impl Into<String>) -> Self {
        Self {
            name: name.into(),
            base_url: base_url.into(),
            client: Client::builder()
                .timeout(Duration::from_secs(2))
                .build()
                .unwrap_or_default(),
            cache_ttl: Duration::from_millis(200),
        }
    }

    #[instrument(skip(self))]
    pub async fn ticker(&self, symbol: &str) -> anyhow::Result<Ticker> {
        let url = format!("{}/api/v3/ticker/price?symbol={}", self.base_url, symbol);
        let text = self.client.get(&url).send().await?.text().await?;
        let v: serde_json::Value = serde_json::from_str(&text)?;
        Ok(Ticker {
            symbol: symbol.into(),
            price: v["price"].as_str().and_then(|s| s.parse().ok()).unwrap_or(0.0),
            ts: std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .ok()
                .map(|d| d.as_millis() as i64)
                .unwrap_or(0),
        })
    }
}
