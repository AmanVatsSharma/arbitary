import { Module } from '@nestjs/common';
import { ExecutionModule } from '../execution/execution.module';
import { CredentialsService } from './credentials.service';
import { SettingsController } from './settings.controller';
import { ServerIpService } from './server-ip.service';
import { SettingsCoreModule } from './settings-core.module';

@Module({
  imports: [SettingsCoreModule, ExecutionModule],
  controllers: [SettingsController],
  providers: [CredentialsService, ServerIpService],
  exports: [CredentialsService],
})
export class SettingsModule {}
