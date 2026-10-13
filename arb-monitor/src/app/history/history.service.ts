import { Injectable } from '@nestjs/common';
import type { HistoryDay, HistoryOrder, HistoryOrdersPage, HistoryPair, HistoryRefreshResult } from '@arb-monitor/shared-types';
import { DatabaseService } from '../database/database.service';
import { VenueRegistry } from '../execution/venues/venue-registry';
import type { OrdersQuery } from './query';
import { dayOf, daysBetween, pairsOf, startOfDay, summarizeDays, toHistoryOrder, type LedgerFillRow, type LedgerOrderRow } from './summary';

export const HISTORY_CLOCK = 'HISTORY_CLOCK';

const DAY_MS = 86_400_000;
/** The most orders one summary reads: a quarter of a busy trading day, every day, fits well inside it. */
const SUMMARY_ROWS = 20_000;
const RECONCILE_DAYS = 7;
const RECONCILE_BATCH = 60;

/**
 * Reads the order ledger as the history page shows it: orders by UTC day with their fills, the daily totals, the pairs
 * with their net result, and a check of open orders against the exchanges. It places nothing and changes nothing but the
 * recorded state of an order the exchange has since filled or cancelled.
 */
@Injectable()
export class HistoryService {
  constructor(
    private readonly db: DatabaseService,
    private readonly registry: VenueRegistry,
    private readonly now: () => number = Date.now,
  ) {}

  private bounds(from: string, to: string): { fromMs: number; toMs: number } {
    return { fromMs: startOfDay(from), toMs: startOfDay(to) + DAY_MS };
  }

  private async attach(rows: LedgerOrderRow[]): Promise<HistoryOrder[]> {
    const fills = await this.db.loadLedgerFills(rows.map((r) => r.id));
    return rows.map((r) => toHistoryOrder(r, fills));
  }

  /** One page of orders for the days asked, newest first. Throws DatabaseUnavailableError when the database is down. */
  async orders(q: OrdersQuery): Promise<HistoryOrdersPage> {
    const { fromMs, toMs } = this.bounds(q.from, q.to);
    const page = await this.db.queryLedgerOrders({
      fromMs, toMs, exchange: q.exchange, statusGroup: q.statusGroup, side: q.side, symbol: q.symbol, source: q.source, limit: q.limit, offset: q.offset,
    });
    return { from: q.from, to: q.to, total: page.total, items: await this.attach(page.rows) };
  }

  /** The pairs that started in the days asked, newest first. */
  async pairs(from: string, to: string): Promise<HistoryPair[]> {
    const { fromMs, toMs } = this.bounds(from, to);
    const rows = await this.db.queryPairOrders(fromMs, toMs);
    return pairsOf(await this.attach(rows)).filter((p) => p.at >= fromMs && p.at < toMs);
  }

  /** The last `days` days, today first, each with its totals (a day with no orders is zeros). */
  async days(days: number): Promise<HistoryDay[]> {
    const today = dayOf(this.now());
    const list = daysBetween(dayOf(startOfDay(today) - (days - 1) * DAY_MS), today);
    if (list.length === 0) return [];
    const { fromMs, toMs } = this.bounds(list[0], list[list.length - 1]);
    const page = await this.db.queryLedgerOrders({ fromMs, toMs, statusGroup: 'all', limit: SUMMARY_ROWS, offset: 0 });
    const orders = await this.attach(page.rows);
    const pairs = await this.pairs(list[0], list[list.length - 1]);
    return summarizeDays(orders, pairs, list).reverse();
  }

  /** Every order matching the filters, for a spreadsheet (no paging, capped). */
  async exportOrders(q: OrdersQuery): Promise<HistoryOrder[]> {
    return (await this.orders({ ...q, limit: SUMMARY_ROWS, offset: 0 })).items;
  }

  /**
   * Asks the exchange about each order that was open or never confirmed and records what it says (filled, cancelled, a
   * partial fill). An order is skipped when no exchange id was recorded for it (older orders), its exchange is not
   * connected, or the exchange does not answer; nothing is guessed.
   */
  async refresh(): Promise<HistoryRefreshResult> {
    const rows = await this.db.openLedgerOrders(this.now() - RECONCILE_DAYS * DAY_MS, RECONCILE_BATCH);
    const result: HistoryRefreshResult = { checked: 0, updated: 0, skipped: 0 };
    for (const row of rows) {
      const venue = this.registry.get(row.exchange);
      if (!row.exchangeOrderId || !venue || !venue.isConfigured) {
        result.skipped += 1;
        continue;
      }
      result.checked += 1;
      let seen;
      try {
        seen = await venue.getOrder(row.exchangeOrderId, row.symbol ?? undefined);
      } catch {
        seen = null;
      }
      if (!seen) {
        result.skipped += 1;
        continue;
      }
      const same = seen.status === row.status && seen.filledSize === row.filledSize && (seen.avgFillPrice === undefined || seen.avgFillPrice === row.avgFillPrice);
      if (same) continue;
      await this.db.updateLedgerOrder(row.id, { status: seen.status, filledSize: seen.filledSize, avgFillPrice: seen.avgFillPrice });
      result.updated += 1;
    }
    return result;
  }
}
