use arb_core::*;

pub struct Gateway {
    pub name: String,
}

impl Gateway {
    pub async fn connect(&mut self) -> anyhow::Result<()> {
        Ok(())
    }
}
