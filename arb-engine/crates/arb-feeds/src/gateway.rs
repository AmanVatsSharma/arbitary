use async_trait::async_trait;

pub struct Gateway;

impl Gateway {
    pub async fn connect(&self, _config: &ExchangeConfig) -> anyhow::Result<()> {
        Ok(())
    }
}
