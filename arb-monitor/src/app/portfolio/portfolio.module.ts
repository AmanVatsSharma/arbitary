import { Module } from '@nestjs/common';
import { ExecutionModule } from '../execution/execution.module';
import { PortfolioController } from './portfolio.controller';
import { PortfolioService } from './portfolio.service';
import { PriceService } from './price.service';

@Module({
  imports: [ExecutionModule],
  controllers: [PortfolioController],
  providers: [PortfolioService, { provide: PriceService, useFactory: () => new PriceService() }],
  exports: [PortfolioService],
})
export class PortfolioModule {}
