import { Module } from '@nestjs/common';
import { AutoTradeService } from './auto-trade.service';

@Module({
  providers: [AutoTradeService],
  exports: [AutoTradeService],
})
export class AutoTradeModule {}
