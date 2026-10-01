use tokio::sync::mpsc;

#[derive(Debug)]
pub struct Monitor {
    rx: mpsc::Receiver<arb_feeds::Event>,
}

impl Monitor {
    pub fn new(rx: mpsc::Receiver<arb_feeds::Event>) -> Self {
        Self { rx }
    }

    pub async fn run(&mut self) {
        while let Some(ev) = self.rx.recv().await {
            let _ = ev;
        }
    }
}
