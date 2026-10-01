use rusqlite::Connection;

pub struct EventStore {
    conn: Connection,
}

impl EventStore {
    pub fn open(path: &str) -> anyhow::Result<Self> {
        let conn = Connection::open(path)?;
        conn.execute_batch(
            "CREATE TABLE IF NOT EXISTS fills (id INTEGER PRIMARY KEY, symbol TEXT, side TEXT, price REAL, size REAL, fee REAL, ts_ms INTEGER);"
        )?;
        Ok(Self { conn })
    }

    pub fn append_fill(&self, fill: &arb_core::Fill) -> anyhow::Result<()> {
        self.conn.execute(
            "INSERT INTO fills (symbol, side, price, size, fee, ts_ms) VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            (&fill.symbol, format!("{:?}", fill.side), fill.price, fill.size, fill.fee, fill.ts_ms),
        )?;
        Ok(())
    }
}
