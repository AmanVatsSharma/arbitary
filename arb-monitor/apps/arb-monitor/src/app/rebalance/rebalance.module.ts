import { Module } from '@nestjs/common';
import { RebalanceController } from './rebalance.controller';
import { RebalanceService } from './rebalance.service';

@Module({
  imports: [],
  controllers: [RebalanceController],
  providers: [RebalanceService],
  exports: [RebalanceService],
})
export class RebalanceModule {}
