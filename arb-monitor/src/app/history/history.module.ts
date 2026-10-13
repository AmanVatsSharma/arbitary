import { Module } from '@nestjs/common';
import { DatabaseService } from '../database/database.service';
import { ExecutionModule } from '../execution/execution.module';
import { VenueRegistry } from '../execution/venues/venue-registry';
import { SettingsCoreModule } from '../settings/settings-core.module';
import { HistoryController } from './history.controller';
import { HistoryService } from './history.service';

/** The order history page's backend: read-only over the ledger, plus a check of open orders against the exchanges. */
@Module({
  imports: [ExecutionModule, SettingsCoreModule],
  controllers: [HistoryController],
  providers: [
    {
      provide: HistoryService,
      useFactory: (db: DatabaseService, registry: VenueRegistry) => new HistoryService(db, registry),
      inject: [DatabaseService, VenueRegistry],
    },
  ],
  exports: [HistoryService],
})
export class HistoryModule {}
