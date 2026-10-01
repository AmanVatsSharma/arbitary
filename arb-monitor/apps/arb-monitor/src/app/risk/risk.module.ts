import { Module } from '@nestjs/common';
import { RiskService } from './risk.service';

@Module({
  imports: [],
  providers: [RiskService],
  exports: [RiskService],
})
export class RiskModule {}
