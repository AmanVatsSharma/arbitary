import { BadRequestException, Body, ConflictException, Controller, ForbiddenException, Get, Post, Put, Query, Req, ServiceUnavailableException } from '@nestjs/common';
import type { ArbitrageSettings, TraderState, TraderSummary, TraderTrade } from '@arb-monitor/shared-types';
import { DatabaseUnavailableError } from '../database/database.service';
import type { Parsed as QueryParsed } from '../microstructure/query';
import { AuditService } from '../settings/audit.service';
import { clientIp, RequestLike } from '../settings/client-ip';
import { parseSummaryQuery, parseTradesQuery } from './query';
import { LIVE_CONFIRMATION, parseModeRequest } from './settings';
import { ArbitrageSettingsService, SettingsValidationError } from './settings.service';
import { TraderNotReadyError, TraderService } from './trader.service';

function ok<T>(parsed: QueryParsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** The auto-trader: its state, its settings, the mode switch (live needs the typed confirmation), the stop button, its trades. */
@Controller('trader')
export class TraderController {
  constructor(
    private readonly trader: TraderService,
    private readonly settings: ArbitrageSettingsService,
    private readonly audit: AuditService,
  ) {}

  @Get('state')
  state(): TraderState {
    return this.trader.state();
  }

  @Put('settings')
  async updateSettings(@Body() body: unknown, @Req() req: RequestLike): Promise<ArbitrageSettings> {
    const ip = clientIp(req);
    try {
      const out = await this.settings.update(body);
      await this.audit.record({ ip, action: 'trader.settings', outcome: 'ok', detail: { changed: Object.keys((body as object) ?? {}) } });
      return out;
    } catch (err) {
      if (err instanceof SettingsValidationError) {
        await this.audit.record({ ip, action: 'trader.settings', outcome: 'rejected', detail: { errors: err.errors } });
        throw new BadRequestException({ code: 'invalid_settings', message: err.message, errors: err.errors });
      }
      if (err instanceof DatabaseUnavailableError) throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable, so the settings were not saved.' });
      throw err;
    }
  }

  @Post('mode')
  async mode(@Body() body: unknown, @Req() req: RequestLike): Promise<TraderState> {
    const ip = clientIp(req);
    const parsed = parseModeRequest(body);
    if (parsed.ok === false) {
      const needsConfirm = (body as { mode?: unknown } | null)?.mode === 'live';
      throw new BadRequestException({ code: needsConfirm ? 'confirmation_required' : 'invalid_input', message: parsed.errors.join(' '), confirm: needsConfirm ? LIVE_CONFIRMATION : undefined });
    }
    try {
      await this.trader.setMode(parsed.value, ip);
    } catch (err) {
      if (err instanceof TraderNotReadyError) throw new ConflictException({ code: 'trader_not_ready', message: err.message });
      if (/switched off on this server/.test((err as Error).message)) throw new ForbiddenException({ code: 'autotrade_disabled', message: (err as Error).message });
      throw err;
    }
    return this.trader.state();
  }

  @Post('halt')
  async halt(@Req() req: RequestLike): Promise<TraderState> {
    void req;
    await this.trader.halt('Stopped by you.');
    return this.trader.state();
  }

  @Get('trades')
  async trades(@Query() query: Record<string, unknown>): Promise<TraderTrade[]> {
    const q = ok(parseTradesQuery(query));
    return this.trader.trades(q.limit, q.mode);
  }

  @Get('summary')
  async summary(@Query() query: Record<string, unknown>): Promise<TraderSummary> {
    return this.trader.summary(ok(parseSummaryQuery(query)).hours);
  }
}
