import { Module } from '@nestjs/common';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';
import { ExchangeService } from '../exchange/exchange.service';
import { RiskService } from '../risk/risk.service';

@Module({
  controllers: [PortfolioController],
  providers: [PortfolioService, ExchangeService, RiskService],
  exports: [PortfolioService],
})
export class PortfolioModule {}
