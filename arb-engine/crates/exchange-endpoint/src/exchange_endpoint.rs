use arb_core::*;
use serde::Deserialize;

#[derive(Debug, Clone, Deserialize)]
pub struct ExchangeEndpoint {
    pub name: String,
    pub rest_url: String,
    pub ws_url: String,
    pub api_key: Option<String>,
}
