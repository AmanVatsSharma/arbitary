use clap::{Parser, Subcommand};

#[derive(Parser)]
#[command(name = "arb-engine", about = "Cross-exchange arbitrage engine")]
pub struct Cli {
    #[command(subcommand)]
    pub command: Commands,
}

#[derive(Subcommand)]
pub enum Commands {
    Run {
        #[arg(long)]
        config: std::path::PathBuf,
    },
    Book {
        symbol: String,
    },
}
