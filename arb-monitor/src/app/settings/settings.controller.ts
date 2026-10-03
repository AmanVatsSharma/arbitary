import {
  BadRequestException, Body, Controller, Delete, Get, Put, Req, ServiceUnavailableException,
} from '@nestjs/common';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import { dailyWindowStart } from '../execution/daily-window';
import { AuditService } from './audit.service';
import { clientIp, RequestLike } from './client-ip';
import { CredentialsService } from './credentials.service';
import { LimitsValidationError } from './limits';
import { LimitsService } from './limits.service';

function dbDown(err: unknown): never {
  if (err instanceof DatabaseUnavailableError) {
    throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable.' });
  }
  throw err;
}

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly limits: LimitsService,
    private readonly audit: AuditService,
    private readonly db: DatabaseService,
  ) {}

  @Get('exchange')
  status() {
    return this.credentials.status().catch(dbDown);
  }

  @Put('exchange')
  connect(@Body() body: { apiKey?: unknown; apiSecret?: unknown; baseUrl?: unknown }, @Req() req: RequestLike) {
    if (body && typeof body === 'object' && 'baseUrl' in body) {
      throw new BadRequestException({
        code: 'base_url_not_allowed',
        message: 'The exchange endpoint is fixed to Binance mainnet and cannot be changed.',
      });
    }
    return this.credentials.connect(body?.apiKey, body?.apiSecret, clientIp(req)).catch(dbDown);
  }

  @Delete('exchange')
  disconnect(@Req() req: RequestLike) {
    return this.credentials.disconnect(clientIp(req)).catch(dbDown);
  }

  @Get('limits')
  getLimits() {
    return this.limits.get().catch(dbDown);
  }

  @Put('limits')
  async putLimits(@Body() body: unknown, @Req() req: RequestLike) {
    try {
      const limits = await this.limits.put(body);
      await this.audit.record({ ip: clientIp(req), action: 'settings.limits.update', outcome: 'ok', detail: { ...limits } });
      return limits;
    } catch (err) {
      if (err instanceof LimitsValidationError) {
        throw new BadRequestException({ code: 'invalid_limits', message: err.message });
      }
      return dbDown(err);
    }
  }

  /** Notional accepted since the start of the current day window: the number the daily limit is checked against. */
  @Get('usage')
  async usage() {
    try {
      const windowStart = dailyWindowStart(new Date());
      const spentTodayUsd = await this.db.dailyNotionalSince(windowStart);
      return { spentTodayUsd, windowStart: windowStart.toISOString() };
    } catch (err) {
      return dbDown(err);
    }
  }

  @Get('audit')
  recentChanges() {
    return this.audit.recent(20, 'settings.');
  }
}
