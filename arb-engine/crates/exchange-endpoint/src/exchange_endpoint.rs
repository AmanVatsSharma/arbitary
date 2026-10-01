use std::time::Duration;
use reqwest::Client;
use serde::Deserialize;

#[derive(Debug, Deserialize)]
pub struct ExchangeEndpoint {
    pub exchange: String,
    pub rest: String,
    pub ws: String,
    pub api_key_env: Option<String>,
}

#[derive(Debug, Clone)]
pub struct AuthenticatedClient {
    pub inner: Client,
    pub api_key: String,
    pub secret: String,
    pub passphrase: Option<String>,
}

impl AuthenticatedClient {
    pub fn new(api_key: impl Into<String>, secret: impl Into<String>) -> Self {
        Self {
            inner: Client::builder()
                .timeout(Duration::from_secs(3))
                .build()
                .unwrap_or_default(),
            api_key: api_key.into(),
            secret: secret.into(),
            passphrase: None,
        }
    }
}
