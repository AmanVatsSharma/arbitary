import { Module } from '@nestjs/common';
import { ArbController } from './arb.controller';
import { ArbService } from './arb.service';

@Module({
  imports: [],
  controllers: [ArbController],
  providers: [ArbService],
  exports: [ArbService],
})
export class ArbModule {}
