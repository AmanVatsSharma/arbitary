import {
  BadRequestException, Body, Controller, Delete, Get, NotFoundException, Param, Put, Req, ServiceUnavailableException,
} from '@nestjs/common';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import { dailyWindowStart } from '../execution/daily-window';
import { ALL_VENUES } from '../execution/venues/enabled-venues';
import { AuditService } from './audit.service';
import { clientIp, RequestLike } from './client-ip';
import { CredentialsService } from './credentials.service';
import { LimitsValidationError } from './limits';
import { LimitsService } from './limits.service';
import { ServerIpService } from './server-ip.service';

function dbDown(err: unknown): never {
  if (err instanceof DatabaseUnavailableError) {
    throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable.' });
  }
  throw err;
}

function exchangeParam(id: string): ExchangeType {
  if (!ALL_VENUES.includes(id as ExchangeType)) {
    throw new NotFoundException({ code: 'unknown_exchange', message: 'Unknown exchange.' });
  }
  return id as ExchangeType;
}

/** The endpoint of every exchange is a constant in code; nothing a client sends can change it. */
function refuseBaseUrl(body: unknown): void {
  if (body && typeof body === 'object' && 'baseUrl' in body) {
    throw new BadRequestException({
      code: 'base_url_not_allowed',
      message: 'The exchange endpoint is fixed to mainnet and cannot be changed.',
    });
  }
}

type ConnectBody = { apiKey?: unknown; apiSecret?: unknown; passphrase?: unknown; tradeOnlyConfirmed?: unknown; baseUrl?: unknown };

const pick = (b: ConnectBody | undefined) => ({
  apiKey: b?.apiKey,
  apiSecret: b?.apiSecret,
  passphrase: b?.passphrase,
  tradeOnlyConfirmed: b?.tradeOnlyConfirmed,
});

@Controller('settings')
export class SettingsController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly limits: LimitsService,
    private readonly audit: AuditService,
    private readonly db: DatabaseService,
    private readonly serverIp: ServerIpService,
  ) {}

  /** Binance, kept for the existing UI. */
  @Get('exchange')
  status() {
    return this.credentials.status('binance').catch(dbDown);
  }

  @Put('exchange')
  connect(@Body() body: ConnectBody, @Req() req: RequestLike) {
    refuseBaseUrl(body);
    return this.credentials.connect('binance', pick(body), clientIp(req)).catch(dbDown);
  }

  @Delete('exchange')
  disconnect(@Req() req: RequestLike) {
    return this.credentials.disconnect('binance', clientIp(req)).catch(dbDown);
  }

  /** Every exchange: connection status, whether orders are switched on, whether a passphrase is needed. */
  @Get('exchanges')
  allExchanges() {
    return this.credentials.statusAll().catch(dbDown);
  }

  @Get('exchanges/:id')
  oneExchange(@Param('id') id: string) {
    return this.credentials.status(exchangeParam(id)).catch(dbDown);
  }

  @Put('exchanges/:id')
  connectExchange(@Param('id') id: string, @Body() body: ConnectBody, @Req() req: RequestLike) {
    const exchange = exchangeParam(id);
    refuseBaseUrl(body);
    return this.credentials.connect(exchange, pick(body), clientIp(req)).catch(dbDown);
  }

  @Delete('exchanges/:id')
  disconnectExchange(@Param('id') id: string, @Req() req: RequestLike) {
    return this.credentials.disconnect(exchangeParam(id), clientIp(req)).catch(dbDown);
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

  /** The IPv4 address exchanges see when this server calls them: what to put on an API key's IP whitelist. */
  @Get('server-ip')
  serverAddress() {
    return this.serverIp.get();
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
