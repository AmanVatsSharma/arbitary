'use client';

import { memo, useEffect, useState } from 'react';
import type { OrderRequest } from '../lib/trading-store';
import { useTradingState } from '../lib/trading-store';
import { EXCHANGE_META } from './exchange-meta';
import { fmtMs, fmtPct, fmtUSD, fmtClock } from '../lib/format';
import styles from './TradeHistory.module.css';

const STATUS_CLASS: Record<string, string> = {
  filled: styles.pillLive,
  pending: styles.pillWarn,
  submitted: styles.pillWarn,
  partially_filled: styles.pillWarn,
  cancelled: styles.pillDown,
  failed: styles.pillDown,
};

interface BackendFill {
  id: string;
  orderId: string;
  exchange: string;
  side: string;
  price: number;
  size: number;
  fee: number;
  feeAsset: string;
  timestamp: string;
}

function fillToOrder(fill: BackendFill): OrderRequest {
  return {
    id: fill.orderId,
    exchange: fill.exchange,
    pair: 'BTCUSDT',
    side: fill.side as 'buy' | 'sell',
    type: 'market',
    quantity: fill.size,
    takerFeeBps: fill.fee > 0 ? (fill.fee / (fill.price * fill.size)) * 10_000 : 10,
    latencyMs: 0,
    placedAt: new Date(fill.timestamp).getTime(),
    status: 'filled',
    netPct: 0,
    pnl: 0,
    filledQty: fill.size,
    avgFillPrice: fill.price,
    filledAt: new Date(fill.timestamp).getTime(),
    route: `${fill.exchange} fill`,
  };
}

function TradeHistoryBase() {
  const sessionOrders = useTradingState((s) => s.orders);
  const [backendFills, setBackendFills] = useState<OrderRequest[]>([]);

  // Poll backend fills every 3s — real exchange fills
  useEffect(() => {
    let active = true;
    const fetchFills = async () => {
      try {
        const res = await fetch('/api/trades/fills');
        if (active && res.ok) {
          const data = (await res.json()) as BackendFill[];
          if (Array.isArray(data)) {
            setBackendFills(data.map(fillToOrder));
          }
        }
      } catch { /* silent */ }
    };
    fetchFills();
    const id = setInterval(fetchFills, 3_000);
    return () => { active = false; clearInterval(id); };
  }, []);

  // Merge: backend fills take priority; session-only orders fill the rest
  const fillIds = new Set(backendFills.map((f) => f.id));
  const sessionOnly = sessionOrders.filter((o) => !fillIds.has(o.id));
  const all = [...backendFills, ...sessionOnly].sort(
    (a, b) => b.placedAt - a.placedAt,
  );

  if (!all.length) {
    return (
      <div className={styles.panel} style={{ padding: 20, textAlign: 'center' }}>
        <span className={styles.muted}>No trades yet — place an order to get started.</span>
      </div>
    );
  }

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Trade History</span>
        <span className={styles.muted}>{all.length} order{all.length !== 1 ? 's' : ''}</span>
      </div>
      <div className={styles.tableWrap}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Time</th>
              <th>ID</th>
              <th>Exchange</th>
              <th>Side</th>
              <th>Type</th>
              <th>Status</th>
              <th style={{ textAlign: 'right' }}>Size</th>
              <th style={{ textAlign: 'right' }}>Fill Price</th>
              <th style={{ textAlign: 'right' }}>Filled</th>
              <th>Net %</th>
              <th>PnL</th>
              <th>Latency</th>
            </tr>
          </thead>
          <tbody>
            {all.map((o: OrderRequest) => (
              <tr key={o.id}>
                <td className={styles.mono} style={{ fontSize: 11, color: 'var(--text-faint)' }}>
                  {fmtClock(new Date(o.placedAt))}
                </td>
                <td className={styles.mono} style={{ fontSize: 11 }}>
                  {o.id.slice(0, 10)}
                </td>
                <td>
                  <span className={styles.exCell}>
                    <span
                      className={styles.exSwatch}
                      style={{ background: EXCHANGE_META[o.exchange]?.color ?? '#888' }}
                    />
                    {EXCHANGE_META[o.exchange]?.label ?? o.exchange}
                  </span>
                </td>
                <td className={o.side === 'buy' ? styles.cellGood : styles.cellBad}>
                  {o.side.toUpperCase()}
                </td>
                <td>{o.type}</td>
                <td>
                  <span className={styles.pill + ' ' + (STATUS_CLASS[o.status] ?? '')}>
                    {o.status}
                  </span>
                </td>
                <td style={{ textAlign: 'right' }}>{o.quantity.toFixed(6)}</td>
                <td style={{ textAlign: 'right' }}>
                  {o.avgFillPrice ? `$${o.avgFillPrice.toFixed(2)}` : 'market'}
                </td>
                <td style={{ textAlign: 'right' }}>
                  {(o.filledQty ?? o.quantity).toFixed(6)}
                </td>
                <td className={styles.mono}>{fmtPct(o.netPct ?? 0)}</td>
                <td className={styles.mono}>
                  {(o.pnl ?? 0) >= 0 ? '+' : ''}{fmtUSD(o.pnl ?? 0)}
                </td>
                <td className={styles.mono}>{o.latencyMs > 0 ? fmtMs(o.latencyMs) : '—'}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

export const TradeHistory = memo(TradeHistoryBase);
