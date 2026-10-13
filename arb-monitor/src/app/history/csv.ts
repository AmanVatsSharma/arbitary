import type { HistoryOrder } from '@arb-monitor/shared-types';
import { toCsv } from '../trader/csv';
import { dayOf } from './summary';

/** The order history as a spreadsheet: one line per order, times in UTC, fees in USD where they could be worked out. */
export const ordersCsv = (orders: readonly HistoryOrder[]): string =>
  toCsv(
    ['time_utc', 'day', 'exchange', 'symbol', 'side', 'type', 'status', 'size', 'price', 'filled_size', 'avg_fill_price', 'filled_usd', 'notional_usd', 'fee_usd', 'source', 'pair_id', 'exchange_order_id', 'reason'],
    orders.map((o) => [
      new Date(o.at).toISOString(), dayOf(o.at), o.exchange, o.symbol, o.side, o.type, o.status, o.size, o.price, o.filledSize, o.avgFillPrice,
      o.filledUsd, o.notionalUsd, o.feeUsd, o.source, o.pairId, o.exchangeOrderId, o.reason,
    ]),
  );
