import { Module } from '@nestjs/common';
import { AutoTraderController } from './auto-trade.controller';
import { AutoTraderService } from './auto-trade.service';
import { ArbitrageService } from '../arbitrage/arbitrage.service';
import { ExecutionService } from '../execution/execution.service';
import { RiskService } from '../risk/risk.service';
import { EventEmitterModule } from '@nestjs/event-emitter';

@Module({
  imports: [EventEmitterModule],
  controllers: [AutoTraderController],
  providers: [AutoTraderService, ArbitrageService, ExecutionService, RiskService],
  exports: [AutoTraderService],
})
export class AutoTraderModule {}
