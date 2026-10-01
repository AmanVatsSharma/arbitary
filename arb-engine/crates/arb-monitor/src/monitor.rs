use std::time::{Duration, Instant};

#[derive(Debug, Clone, Copy)]
pub enum Health {
    Healthy,
    Degraded(String),
    Down,
}

pub struct Monitor {
    last_ok: Instant,
}

impl Monitor {
    pub fn new() -> Self {
        Self { last_ok: Instant::now() }
    }

    pub fn check(&mut self, ok: bool) -> Health {
        if ok { self.last_ok = Instant::now(); Health::Healthy }
        else if self.last_ok.elapsed() < Duration::from_secs(30) { Health::Degraded("heartbeat missed".into()) }
        else { Health::Down }
    }
}
