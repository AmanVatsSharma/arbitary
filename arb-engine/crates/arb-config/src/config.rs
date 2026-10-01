use serde::Deserialize;
use std::env;

#[derive(Debug, Clone, Deserialize)]
pub struct AppConfig {
    pub env: String,
    pub log_level: String,
    pub default_max_notional: f64,
    pub default_min_spread_bps: f64,
}

impl Default for AppConfig {
    fn default() -> Self {
        Self {
            env: env::var("ARB_ENV").unwrap_or_else(|_| "paper".into()),
            log_level: env::var("ARB_LOG").unwrap_or_else(|_| "info".into()),
            default_max_notional: 1_000.0,
            default_min_spread_bps: 5.0,
        }
    }
}
