import { BadRequestException, Body, Controller, Get, Inject, Optional, Post, Query, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import type { DataStats } from '@arb-monitor/shared-types';
import { DatabaseService, DatabaseUnavailableError } from '../database/database.service';
import type { Parsed } from '../microstructure/query';
import { AuditService } from '../settings/audit.service';
import { clientIp, RequestLike } from '../settings/client-ip';
import { shadowCsv, tradesCsv } from './csv';
import { parseExportQuery, parsePruneBody } from './query';

export const DATA_CLOCK = 'DATA_CLOCK';

const MAX_EXPORT_ROWS = 20_000;

function ok<T>(parsed: Parsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** What the arbitrage data page manages: how much history there is, deleting old history, and CSV downloads. */
@Controller('data')
export class DataController {
  constructor(
    private readonly db: DatabaseService,
    private readonly audit: AuditService,
    @Optional() @Inject(DATA_CLOCK) private readonly now: () => number = Date.now,
  ) {}

  @Get('stats')
  stats(): Promise<DataStats> {
    return this.db.dataStats();
  }

  /** Deletes history (the scanner's gaps or the trader's trades) older than a number of days. Nothing else can be deleted here. */
  @Post('prune')
  async prune(@Body() body: unknown, @Req() req: RequestLike): Promise<{ table: string; olderThanDays: number; deleted: number }> {
    const p = ok(parsePruneBody(body));
    try {
      const deleted = await this.db.pruneOlderThan(p.table, this.now() - p.olderThanDays * 86_400_000);
      await this.audit.record({ ip: clientIp(req), action: 'data.prune', outcome: 'ok', detail: { table: p.table, olderThanDays: p.olderThanDays, deleted } });
      return { table: p.table, olderThanDays: p.olderThanDays, deleted };
    } catch (err) {
      if (err instanceof DatabaseUnavailableError) throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable, so nothing was deleted.' });
      throw err;
    }
  }

  @Get('export')
  async export(@Query() query: Record<string, unknown>, @Res({ passthrough: true }) res: { setHeader(name: string, value: string): void }): Promise<string> {
    const q = ok(parseExportQuery(query));
    const since = this.now() - q.hours * 3_600_000;
    const csv = q.table === 'shadow' ? shadowCsv(await this.db.loadShadow(since, MAX_EXPORT_ROWS)) : tradesCsv(await this.db.loadTrades(since, MAX_EXPORT_ROWS));
    const day = new Date(this.now()).toISOString().slice(0, 10).replace(/-/g, '');
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="arbitary-${q.table}-${day}.csv"`);
    return csv;
  }
}
