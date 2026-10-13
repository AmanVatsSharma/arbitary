'use client';

import { useState } from 'react';
import type { HistoryOrder, HistoryOrdersPage } from '@arb-monitor/shared-types';
import { exchangeColor, exchangeLabel } from '../../lib/exchange-meta';
import { ALL_EXCHANGES } from '../../lib/settings-form';
import { fmtDecimal, fmtMoney } from '../../lib/format';
import { feeLabel, fillText, filtersActive, sourceLabel, statusLabel, statusTone, type HistoryFilters } from '../../lib/history-format';
import { Badge, Button, EmptyState, Field, InlineAlert, Input, Select, Skeleton } from '../ui';
import { ChevronLeft, ChevronRight, History } from '../ui/icons';
import table from '../ui/table.module.css';
import styles from './history.module.css';
import { OrderDialog } from './OrderDialog';

export const PAGE_SIZE = 100;

const timeOf = (ms: number): string => new Date(ms).toISOString().slice(11, 19);

function Exchange({ id }: { id: HistoryOrder['exchange'] }) {
  return (
    <span className={styles.exchange}>
      <span className={styles.marker} style={{ background: exchangeColor(id) }} aria-hidden />
      {exchangeLabel(id)}
    </span>
  );
}

/** What price or limit the order had: the average fill when it traded, else the limit price, else "market". */
function priceText(o: HistoryOrder): string {
  if (o.filledSize > 0) return fillText(o);
  return o.type === 'limit' && o.price !== null ? `limit ${fmtDecimal(o.price)}` : 'market';
}

/** One day's orders: filter by pair, exchange, state, side and source, open any order for its fills and fees, page through them. */
export function OrdersPanel({
  filters,
  onFilters,
  page,
  error,
  offset,
  onOffset,
}: {
  filters: HistoryFilters;
  onFilters: (f: HistoryFilters) => void;
  page: HistoryOrdersPage | null;
  error: string | null;
  offset: number;
  onOffset: (n: number) => void;
}) {
  const [picked, setPicked] = useState<HistoryOrder | null>(null);
  const set = (patch: Partial<HistoryFilters>) => {
    onOffset(0);
    onFilters({ ...filters, ...patch });
  };
  const current = page !== null && page.from === filters.day;
  const items = current ? page.items : [];
  const total = current ? page.total : 0;
  const first = total === 0 ? 0 : offset + 1;
  const last = Math.min(offset + PAGE_SIZE, total);

  return (
    <>
      <div className={styles.filters}>
        <Field label="Pair" htmlFor="h-symbol">
          <Input id="h-symbol" value={filters.symbol} placeholder="e.g. BTC" onChange={(e) => set({ symbol: e.target.value })} />
        </Field>
        <Field label="Exchange" htmlFor="h-exchange">
          <Select id="h-exchange" value={filters.exchange} onChange={(e) => set({ exchange: e.target.value as HistoryFilters['exchange'] })}>
            <option value="">All exchanges</option>
            {ALL_EXCHANGES.map((e) => (
              <option key={e} value={e}>
                {exchangeLabel(e)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="State" htmlFor="h-status">
          <Select id="h-status" value={filters.status} onChange={(e) => set({ status: e.target.value as HistoryFilters['status'] })}>
            <option value="all">Every state</option>
            <option value="filled">Filled</option>
            <option value="open">Open or partly filled</option>
            <option value="cancelled">Cancelled</option>
            <option value="failed">Failed</option>
            <option value="unconfirmed">Not confirmed</option>
          </Select>
        </Field>
        <Field label="Side" htmlFor="h-side">
          <Select id="h-side" value={filters.side} onChange={(e) => set({ side: e.target.value as HistoryFilters['side'] })}>
            <option value="">Buy and sell</option>
            <option value="buy">Buy</option>
            <option value="sell">Sell</option>
          </Select>
        </Field>
        <Field label="Came from" htmlFor="h-source">
          <Select id="h-source" value={filters.source} onChange={(e) => set({ source: e.target.value as HistoryFilters['source'] })}>
            <option value="">Anywhere</option>
            <option value="manual">Order ticket</option>
            <option value="pair">Two-leg ticket</option>
            <option value="trader">Auto-trader</option>
          </Select>
        </Field>
        {filtersActive(filters) && (
          <Button variant="ghost" onClick={() => set({ exchange: '', status: 'all', side: '', symbol: '', source: '' })}>
            Clear filters
          </Button>
        )}
      </div>

      {error && (
        <div className={styles.pad}>
          <InlineAlert severity="error" title="The order history could not be loaded" detail={error} />
        </div>
      )}

      {!error && !current ? (
        <div className={styles.pad}>
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton height={14} width="70%" />
        </div>
      ) : !error && items.length === 0 ? (
        <EmptyState
          icon={History}
          title={filtersActive(filters) ? 'No order matches these filters' : 'No orders on this day'}
          detail={filtersActive(filters) ? 'Clear the filters to see every order of the day.' : 'Orders placed from the Trade page or by the auto-trader appear here as soon as they are sent.'}
        />
      ) : (
        !error && (
          <div className={table.wrap}>
            <table className={table.table}>
              <thead>
                <tr>
                  <th scope="col">Time (UTC)</th>
                  <th scope="col">Exchange</th>
                  <th scope="col">Pair</th>
                  <th scope="col">Side</th>
                  <th scope="col" className={table.n}>
                    Size
                  </th>
                  <th scope="col" className={table.n}>
                    Price
                  </th>
                  <th scope="col" className={table.n}>
                    Value
                  </th>
                  <th scope="col" className={table.n}>
                    Fee
                  </th>
                  <th scope="col">State</th>
                  <th scope="col">Came from</th>
                </tr>
              </thead>
              <tbody>
                {items.map((o) => (
                  <tr key={o.id} className={styles.clickRow} onClick={() => setPicked(o)}>
                    <td className={table.dim}>{timeOf(o.at)}</td>
                    <td>
                      <Exchange id={o.exchange} />
                    </td>
                    <td>
                      <button type="button" className={styles.linkBtn} onClick={() => setPicked(o)} aria-label={`Details of the ${o.symbol ?? ''} order at ${timeOf(o.at)}`}>
                        {o.symbol ?? '-'}
                      </button>
                    </td>
                    <td className={o.side === 'buy' ? 'buy' : 'sell'}>{o.side === 'buy' ? 'Buy' : 'Sell'}</td>
                    <td className={table.n}>{fmtDecimal(o.size)}</td>
                    <td className={table.n}>{priceText(o)}</td>
                    <td className={table.n}>{o.filledUsd !== null ? fmtMoney(o.filledUsd) : o.notionalUsd !== null ? <span className={styles.muted}>{fmtMoney(o.notionalUsd)}</span> : '-'}</td>
                    <td className={table.n}>{feeLabel(o)}</td>
                    <td>
                      <Badge tone={statusTone(o.status)}>{statusLabel(o.status)}</Badge>
                      {o.stale && <span className={styles.asSeen}>as last seen</span>}
                    </td>
                    <td className={table.dim}>{sourceLabel(o.source)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )
      )}

      {!error && total > 0 && (
        <div className={styles.pager}>
          <span>
            {first} to {last} of {total} {total === 1 ? 'order' : 'orders'}
          </span>
          {total > PAGE_SIZE && (
            <span className={styles.pagerButtons}>
              <Button size="sm" icon={ChevronLeft} disabled={offset === 0} onClick={() => onOffset(Math.max(0, offset - PAGE_SIZE))}>
                Newer
              </Button>
              <Button size="sm" icon={ChevronRight} disabled={offset + PAGE_SIZE >= total} onClick={() => onOffset(offset + PAGE_SIZE)}>
                Older
              </Button>
            </span>
          )}
        </div>
      )}

      <OrderDialog order={picked} onClose={() => setPicked(null)} />
    </>
  );
}
