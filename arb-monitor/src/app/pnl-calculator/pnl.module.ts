import { Module } from '@nestjs/common';
import { PnLCalculatorService } from './pnl-calculator.service';

@Module({
  providers: [PnLCalculatorService],
  exports: [PnLCalculatorService],
})
export class PnlModule {}
