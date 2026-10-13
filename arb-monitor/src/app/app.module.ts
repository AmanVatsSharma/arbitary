import { Module } from '@nestjs/common';
import { DatabaseModule } from './database/database.module';
import { ExecutionModule } from './execution/execution.module';
import { RiskModule } from './risk/risk.module';
import { AutoTradeModule } from './auto-trade/auto-trade.module';
import { ReportingModule } from './reporting/reporting.module';
import { ArbitrageModule } from './arbitrage/arbitrage.module';
import { PnlModule } from './pnl-calculator/pnl.module';
import { TradeExecutorModule } from './trade-executor/trade-executor.module';
import { StreamModule } from './stream/stream.module';
import { BinanceModule } from './binance/binance.module';
import { TradesModule } from './trades/trades.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { SettingsModule } from './settings/settings.module';
import { MicrostructureModule } from './microstructure/microstructure.module';
import { InstrumentsModule } from './instruments/instruments.module';
import { MarketDataModule } from './marketdata/marketdata.module';
import { ScannerModule } from './scanner/scanner.module';
import { TraderModule } from './trader/trader.module';
import { HistoryModule } from './history/history.module';

@Module({
  imports: [
    DatabaseModule,
    ExecutionModule,
    RiskModule,
    AutoTradeModule,
    TradeExecutorModule,
    ReportingModule,
    ArbitrageModule,
    PnlModule,
    StreamModule,
    BinanceModule,
    TradesModule,
    PortfolioModule,
    SettingsModule,
    MicrostructureModule,
    InstrumentsModule,
    MarketDataModule,
    ScannerModule,
    TraderModule,
    HistoryModule,
  ],
})
export class AppModule { }
