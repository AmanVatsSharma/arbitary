'use client';

import { useMemo, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { historyCsvHref, refreshOpenOrders, useHistoryDays, useHistoryOrders } from '../../hooks/useHistory';
import { describeError } from '../../lib/error-messages';
import { fmtMoney, fmtSignedMoney } from '../../lib/format';
import { dayLabel, defaultFilters, isFutureDay, netTone, shiftDay, type HistoryFilters } from '../../lib/history-format';
import { pushToast } from '../../lib/toast-store';
import { Button, InlineAlert, Kpi, PageHeader, Panel } from '../ui';
import { ChevronLeft, ChevronRight, Download, RefreshCw } from '../ui/icons';
import { DaysPanel } from './DaysPanel';
import styles from './history.module.css';
import { OrdersPanel, PAGE_SIZE } from './OrdersPanel';
import { PairsPanel } from './PairsPanel';

type Tab = 'orders' | 'pairs' | 'days';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'orders', label: 'Orders' },
  { id: 'pairs', label: 'Buy and sell pairs' },
  { id: 'days', label: 'Day by day' },
];

const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v);
const DAY = /^\d{4}-\d{2}-\d{2}$/;
const utcToday = (): string => new Date().toISOString().slice(0, 10);

/**
 * Order history: every order the dashboard sent, by day (UTC, the same day the daily order limit counts), with its
 * state, fills, fees and where it came from; the buy-and-sell pairs with what they made; and one row per day. The day
 * and tab live in the address (?day=2026-10-13&tab=pairs), so a day can be bookmarked or shared.
 */
export function HistoryClient() {
  const search = useSearchParams();
  const today = useMemo(utcToday, []);
  const [day, setDay] = useState<string>(() => {
    const d = search.get('day');
    return d && DAY.test(d) && !isFutureDay(d, today) ? d : today;
  });
  const [tab, setTab] = useState<Tab>(() => {
    const t = search.get('tab');
    return isTab(t) ? t : 'orders';
  });
  const [filters, setFilters] = useState<HistoryFilters>(() => defaultFilters(day));
  const [offset, setOffset] = useState(0);
  const [checking, setChecking] = useState(false);

  const days = useHistoryDays(92);
  const orders = useHistoryOrders(filters, PAGE_SIZE, offset);

  const remember = (patch: Record<string, string>) => {
    const url = new URL(window.location.href);
    for (const [k, v] of Object.entries(patch)) url.searchParams.set(k, v);
    window.history.replaceState(null, '', url);
  };
  const changeTab = (t: Tab) => {
    setTab(t);
    remember({ tab: t });
  };
  const goTo = (d: string) => {
    if (!DAY.test(d) || isFutureDay(d, today)) return;
    setDay(d);
    setOffset(0);
    setFilters((f) => ({ ...f, day: d }));
    remember({ day: d });
  };

  async function check() {
    setChecking(true);
    try {
      const r = await refreshOpenOrders();
      if (r.checked === 0 && r.skipped === 0) {
        pushToast({ kind: 'info', title: 'Nothing to check', detail: 'No order is open or unconfirmed.' });
      } else {
        const detail = [`${r.checked} asked about`, `${r.updated} changed`, r.skipped > 0 ? `${r.skipped} could not be checked (no exchange id recorded, the exchange is not connected, or it did not answer)` : null]
          .filter(Boolean)
          .join(', ');
        pushToast({ kind: r.updated > 0 ? 'success' : 'info', title: r.updated > 0 ? 'Order states updated' : 'Nothing changed', detail });
      }
      void orders.refresh();
      void days.refresh();
    } catch (e) {
      pushToast({ kind: 'error', title: 'Could not check the exchanges', detail: describeError(e).detail });
    } finally {
      setChecking(false);
    }
  }

  const stats = days.data?.find((d) => d.day === day) ?? null;
  const pairsTone = stats && stats.pairs > 0 ? netTone(stats.pairsNetUsd) : undefined;
  const ordersError = orders.error ? describeError(orders.error) : null;
  const dbDown = orders.error?.code === 'database_unavailable' || days.error?.code === 'database_unavailable';

  return (
    <>
      <PageHeader
        title="Order history"
        description="Every order sent from this dashboard, day by day: what was asked, what traded, the fees, and where it came from. Days are UTC, the same day the daily order limit counts."
      />

      <div className={styles.stack}>
        {dbDown && <InlineAlert severity="error" title="The order history is unavailable" detail="The database is not reachable, so the ledger cannot be read. Nothing is lost; try again in a moment." />}

        <div className={styles.dayBar}>
          <Button icon={ChevronLeft} aria-label="Previous day" onClick={() => goTo(shiftDay(day, -1))} />
          <span className={styles.dayTitle} aria-live="polite">
            {dayLabel(day, today)}
          </span>
          <Button icon={ChevronRight} aria-label="Next day" disabled={day >= today} onClick={() => goTo(shiftDay(day, 1))} />
          <input type="date" className={styles.dayInput} aria-label="Pick a day" value={day} max={today} onChange={(e) => goTo(e.target.value)} />
          <Button variant="ghost" disabled={day === today} onClick={() => goTo(today)}>
            Today
          </Button>
          <span className={styles.spacer} />
          <Button icon={RefreshCw} loading={checking} onClick={() => void check()}>
            Check open orders
          </Button>
          <a className={styles.csv} href={historyCsvHref(filters)} download>
            <Download size={14} aria-hidden />
            Download CSV
          </a>
        </div>

        <div className={styles.kpis}>
          <Kpi label="Orders" value={stats ? String(stats.orders) : '-'} sub={stats ? `${stats.filled} filled` : undefined} />
          <Kpi label="Bought" value={stats ? fmtMoney(stats.buyUsd) : '-'} sub="filled orders" />
          <Kpi label="Sold" value={stats ? fmtMoney(stats.sellUsd) : '-'} sub="filled orders" />
          <Kpi label="Fees paid" value={stats ? fmtMoney(stats.feesUsd) : '-'} sub={stats && !stats.feesComplete ? 'at least, some not in USD' : 'in dollars'} />
          <Kpi label="Pairs result" value={stats ? (stats.pairs > 0 ? fmtSignedMoney(stats.pairsNetUsd) : '-') : '-'} tone={pairsTone} sub={stats && stats.pairs > 0 ? `of ${stats.pairs} ${stats.pairs === 1 ? 'pair' : 'pairs'}, done ones` : 'completed pairs only'} />
          <Kpi label="Need a look" value={stats ? String(stats.open + stats.unconfirmed + stats.failed) : '-'} sub="unfinished or failed" />
        </div>

        <div className={styles.tabs} role="tablist" aria-label="History sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`htab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`hpanel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className={tab === t.id ? styles.tabOn : styles.tab}
              onClick={() => changeTab(t.id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                const i = TABS.findIndex((x) => x.id === tab);
                const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                changeTab(next.id);
                document.getElementById(`htab-${next.id}`)?.focus();
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`hpanel-${tab}`} aria-labelledby={`htab-${tab}`} className={styles.stack}>
          {tab === 'orders' && (
            <Panel flush>
              <OrdersPanel filters={filters} onFilters={setFilters} page={orders.data} error={ordersError ? ordersError.detail : null} offset={offset} onOffset={setOffset} />
            </Panel>
          )}
          {tab === 'pairs' && (
            <Panel flush>
              <PairsPanel key={day} day={day} />
            </Panel>
          )}
          {tab === 'days' && (
            <Panel flush>
              <DaysPanel days={days.data} today={today} selected={day} error={days.error ? describeError(days.error).detail : null} onPick={(d) => { goTo(d); changeTab('orders'); }} />
            </Panel>
          )}
        </div>

        <div className={styles.notes}>
          <h2>How to read this</h2>
          <ul>
            <li>
              <strong>State</strong> is the last one this dashboard saw. An order that is still open, or that the exchange never confirmed, may have changed since (marked &quot;as last seen&quot;). Use Check open orders to ask the exchanges, which works for orders
              placed from now on and for older ones only when an exchange id was recorded.
            </li>
            <li>
              <strong>Fees</strong> are shown in dollars only when they were paid in USDT or in the coin traded, which can be converted at the fill price. A fee paid in an exchange token is listed as &quot;not in USD&quot; and left out of the totals rather than guessed.
            </li>
            <li>
              <strong>Pairs</strong> are a buy and a sell sent together. The result is the sell minus the buy minus the fees, and only a complete pair is a result: if one side did not fill, the coin left over is shown instead of a profit or a loss.
            </li>
            <li>
              <strong>Cancelled</strong> orders that traded nothing do not count toward the daily order limit. Dry-run trades from the auto-trader are simulated, send nothing and are not listed here: they live on the Arbitrage page under Auto-trader.
            </li>
          </ul>
        </div>
      </div>
    </>
  );
}
