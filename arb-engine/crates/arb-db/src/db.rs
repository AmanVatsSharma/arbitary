use std::sync::Arc;
use tokio::sync::RwLock;
use serde::{Deserialize, Serialize};

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct EventRecord {
    pub id: String,
    pub kind: String,
    pub payload: serde_json::Value,
    pub ts_ms: i64,
}

#[derive(Debug, Clone)]
pub struct DbHandle {
    inner: Arc<RwLock<Vec<EventRecord>>>,
}

impl DbHandle {
    pub fn new() -> Self {
        Self { inner: Arc::new(RwLock::new(vec![])) }
    }

    pub async fn append(&self, record: EventRecord) {
        self.inner.write().await.push(record);
    }

    pub async fn all(&self) -> Vec<EventRecord> {
        self.inner.read().await.clone()
    }
}

impl Default for DbHandle {
    fn default() -> Self {
        Self::new()
    }
}
