use std::collections::VecDeque;

#[derive(Debug, Default)]
pub struct AnalyticsEngine {
    samples: VecDeque<(i64, f64)>,
}

impl AnalyticsEngine {
    pub fn record(&mut self, ts: i64, value: f64) {
        self.samples.push_back((ts, value));
    }

    pub fn rolling_mean(&self) -> f64 {
        let sum: f64 = self.samples.iter().map(|(_, v)| v).sum();
        let n = self.samples.len().max(1);
        sum / n as f64
    }
}
