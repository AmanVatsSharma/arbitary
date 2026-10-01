import { Module } from '@nestjs/common';
import { AppController } from './app.controller';
import { AppService } from './app.service';
import { ArbitrageModule } from './arbitrage/arbitrage.module';
import { ExchangeModule } from './exchange/exchange.module';
import { PortfolioModule } from './portfolio/portfolio.module';
import { RiskModule } from './risk/risk.module';
import { EventEmitterModule } from '@nestjs/event-emitter';

@Module({
  imports: [EventEmitterModule.forRoot(), ArbitrageModule, ExchangeModule, PortfolioModule, RiskModule],
  controllers: [AppController],
  providers: [AppService],
})
export class AppModule {}
