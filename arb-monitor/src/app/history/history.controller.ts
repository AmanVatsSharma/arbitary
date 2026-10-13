import { BadRequestException, Controller, Get, Inject, Optional, Post, Query, Req, Res, ServiceUnavailableException } from '@nestjs/common';
import type { HistoryDay, HistoryOrdersPage, HistoryPair, HistoryRefreshResult } from '@arb-monitor/shared-types';
import { DatabaseUnavailableError } from '../database/database.service';
import type { Parsed } from '../microstructure/query';
import { AuditService } from '../settings/audit.service';
import { clientIp, RequestLike } from '../settings/client-ip';
import { ordersCsv } from './csv';
import { HISTORY_CLOCK, HistoryService } from './history.service';
import { parseDaysQuery, parseOrdersQuery, parsePairsQuery } from './query';
import { dayOf } from './summary';

function ok<T>(parsed: Parsed<T>): T {
  if (parsed.ok === false) throw new BadRequestException({ code: 'invalid_input', message: parsed.message });
  return parsed.value;
}

/** Reading the ledger can only fail one way that matters: without the database there is no history to show. */
async function readable<T>(work: () => Promise<T>): Promise<T> {
  try {
    return await work();
  } catch (err) {
    if (err instanceof DatabaseUnavailableError) {
      throw new ServiceUnavailableException({ code: 'database_unavailable', message: 'The database is unavailable, so the order history cannot be shown.' });
    }
    throw err;
  }
}

/** The order history: every order by UTC day, the daily totals, the buy-and-sell pairs, a CSV, and a check against the exchanges. */
@Controller('history')
export class HistoryController {
  constructor(
    private readonly history: HistoryService,
    private readonly audit: AuditService,
    @Optional() @Inject(HISTORY_CLOCK) private readonly now: () => number = Date.now,
  ) {}

  private today(): string {
    return dayOf(this.now());
  }

  @Get('days')
  async days(@Query() query: Record<string, unknown>): Promise<HistoryDay[]> {
    const q = ok(parseDaysQuery(query, this.today()));
    return readable(() => this.history.days(q.days));
  }

  @Get('orders')
  async orders(@Query() query: Record<string, unknown>): Promise<HistoryOrdersPage> {
    const q = ok(parseOrdersQuery(query, this.today()));
    return readable(() => this.history.orders(q));
  }

  @Get('pairs')
  async pairs(@Query() query: Record<string, unknown>): Promise<HistoryPair[]> {
    const q = ok(parsePairsQuery(query, this.today()));
    return readable(() => this.history.pairs(q.from, q.to));
  }

  @Get('export')
  async export(@Query() query: Record<string, unknown>, @Res({ passthrough: true }) res: { setHeader(name: string, value: string): void }): Promise<string> {
    const q = ok(parseOrdersQuery(query, this.today()));
    const csv = ordersCsv(await readable(() => this.history.exportOrders(q)));
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', `attachment; filename="arbitary-orders-${q.from.replace(/-/g, '')}-${q.to.replace(/-/g, '')}.csv"`);
    return csv;
  }

  /** Asks the exchanges about orders that were open or unconfirmed and records what they say. Places and cancels nothing. */
  @Post('refresh')
  async refresh(@Req() req: RequestLike): Promise<HistoryRefreshResult> {
    const result = await readable(() => this.history.refresh());
    await this.audit.record({ ip: clientIp(req), action: 'history.refresh', outcome: 'ok', detail: { ...result } });
    return result;
  }
}
