import { Module } from '@nestjs/common';
import { MicrostructureController } from './microstructure.controller';
import { MicrostructureService } from './microstructure.service';

@Module({
  controllers: [MicrostructureController],
  providers: [MicrostructureService],
  exports: [MicrostructureService],
})
export class MicrostructureModule {}
