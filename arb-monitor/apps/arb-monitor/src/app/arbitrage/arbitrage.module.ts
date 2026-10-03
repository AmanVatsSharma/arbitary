import { Module } from '@nestjs/common';
import { ArbitrageController } from './arbitrage.controller';
import { ArbitrageService } from './arbitrage.service';
import { ExchangeService } from '../exchange/exchange.service';
import { EventEmitterModule } from '@nestjs/event-emitter';

@Module({
  imports: [EventEmitterModule],
  controllers: [ArbitrageController],
  providers: [ArbitrageService, ExchangeService],
  exports: [ArbitrageService],
})
export class ArbitrageModule {}
