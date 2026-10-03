import { Module } from '@nestjs/common';
import { ExecutionModule } from '../execution/execution.module';
import { CredentialsService } from './credentials.service';
import { SettingsController } from './settings.controller';
import { SettingsCoreModule } from './settings-core.module';

@Module({
  imports: [SettingsCoreModule, ExecutionModule],
  controllers: [SettingsController],
  providers: [CredentialsService],
  exports: [CredentialsService],
})
export class SettingsModule {}
