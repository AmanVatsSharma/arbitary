'use client';

import { memo, useState, useCallback, useEffect, useMemo } from 'react';
import { tradingStore, useTradingState, type OrderRequest } from '../lib/trading-store';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import { fmtUSD, fmtPrice } from '../lib/format';
import { useLiveLatencyRanks } from '../hooks/useLiveLatencyRanks';
import styles from './ui.module.css';

type ConnectionStatus = 'unknown' | 'live' | 'unconfigured';

function ConnectionBanner({ status }: { status: ConnectionStatus }) {
  if (status === 'unknown') return null;
  const isLive = status === 'live';
  return (
    <div
      style={{
        display: 'flex',
        alignItems: 'center',
        gap: 8,
        padding: '8px 12px',
        borderRadius: 8,
        background: isLive ? 'rgba(74, 222, 128, 0.08)' : 'rgba(251, 191, 36, 0.08)',
        border: `1px solid ${isLive ? 'rgba(74, 222, 128, 0.25)' : 'rgba(251, 191, 36, 0.25)'}`,
        color: isLive ? 'var(--green)' : 'var(--yellow)',
        fontSize: 12,
        marginBottom: 12,
      }}
    >
      <span
        style={{
          width: 8,
          height: 8,
          borderRadius: '50%',
          background: isLive ? 'var(--green)' : 'var(--yellow)',
          boxShadow: `0 0 6px ${isLive ? 'var(--green)' : 'var(--yellow)'}`,
        }}
      />
      <span style={{ fontWeight: 600 }}>
        {isLive ? 'Connected — live Binance trading enabled' : 'Not connected — open Settings to add Binance API credentials'}
      </span>
      {!isLive && (
        <a
          href="/system/settings"
          style={{ color: 'var(--yellow)', textDecoration: 'underline', marginLeft: 'auto', fontSize: 11 }}
        >
          Open Settings
        </a>
      )}
    </div>
  );
}

const SIDE_OPTS: Array<{ v: 'buy' | 'sell'; label: string }> = [
  { v: 'buy', label: 'Buy' },
  { v: 'sell', label: 'Sell' },
];

const TYPE_OPTS: Array<'market' | 'limit'> = ['market', 'limit'];

const LATENCY_PILL_COLORS: Record<string, string> = {
  healthy: 'var(--green)',
  degraded: 'var(--yellow)',
  down: 'var(--red)',
  unknown: 'var(--text-faint)',
};

function LatencyBadge({ rank, compact }: { rank: ReturnType<typeof useLiveLatencyRanks>[0]; compact?: boolean }) {
  if (!rank) return null;
  const pillColor = LATENCY_PILL_COLORS[rank.status] ?? 'var(--text-faint)';
  const label = compact
    ? `${rank.latencyMs.toFixed(0)}ms`
    : `${rank.latencyMs.toFixed(0)}ms · #${rank.rank}`;

  return (
    <span
      className={styles.latPill}
      style={{
        background: `${pillColor}18`,
        color: pillColor,
        borderColor: `${pillColor}40`,
      }}
      title={`${rank.label}: ${rank.latencyMs.toFixed(1)}ms (rank #${rank.rank}, +${rank.deltaFromBest.toFixed(1)}ms from best)`}
    >
      {label}
    </span>
  );
}

function OrderPanelBase() {
  const [exchange, setExchange] = useState<string>(EXCHANGE_ORDER[0]);
  const [side, setSide] = useState<'buy' | 'sell'>('buy');
  const [type, setType] = useState<'market' | 'limit'>('market');
  const [quantity, setQuantity] = useState<string>('');
  const [limitPrice, setLimitPrice] = useState<string>('');
  const [autoSelect, setAutoSelect] = useState(true);
  const [connectionStatus, setConnectionStatus] = useState<ConnectionStatus>('unknown');
  const isPlacing = useTradingState((s) => s.isPlacing);
  const toast = useTradingState((s) => s.toast);
  const setToast = tradingStore.setToast;

  // Probe whether the backend strategy is configured (no secrets leaked).
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/execution/config', { cache: 'no-store' });
        const data = await res.json().catch(() => ({}));
        if (!cancelled) setConnectionStatus(data?.configured ? 'live' : 'unconfigured');
      } catch {
        if (!cancelled) setConnectionStatus('unconfigured');
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Live latency data
  const ranks = useLiveLatencyRanks();
  const fastestHealthy = useMemo(
    () => ranks.find((r) => r.status !== 'down' && r.rank === 1) ?? null,
    [ranks],
  );

  // Auto-select fastest healthy exchange when toggle is on and a healthy venue exists
  useEffect(() => {
    if (autoSelect && fastestHealthy && fastestHealthy.exchange !== exchange) {
      setExchange(fastestHealthy.exchange);
    }
  }, [autoSelect, fastestHealthy, exchange]);

  const currentRank = useMemo(
    () => ranks.find((r) => r.exchange === exchange) ?? null,
    [ranks, exchange],
  );

  const place = useCallback(async () => {
    // Guard: refuse to submit a real order when the strategy is unconfigured.
    if (connectionStatus !== 'live') {
      setToast({ id: crypto.randomUUID(), kind: 'error', message: 'Connect Binance in Settings before placing orders.', ts: Date.now() });
      return;
    }

    const qty = parseFloat(quantity);
    if (!qty || qty <= 0) {
      setToast({ id: crypto.randomUUID(), kind: 'error', message: 'Invalid size', ts: Date.now() });
      return;
    }
    const body: Record<string, unknown> = {
      exchange,
      side,
      type,
      size: qty,
    };
    if (type === 'limit') {
      // Shared-types declares `price?: number`; the backend reads that key.
      // Must use `price`, not `limitPrice`, otherwise the LIMIT order is sent
      // to Binance with no price and the exchange rejects it.
      const p = limitPrice.trim() ? parseFloat(limitPrice) : NaN;
      if (!Number.isFinite(p) || p <= 0) {
        setToast({ id: crypto.randomUUID(), kind: 'error', message: 'Limit price is required for LIMIT orders', ts: Date.now() });
        return;
      }
      body.price = p;
    }
    const requestId = crypto.randomUUID();
    const order: OrderRequest = {
      id: requestId,
      exchange,
      pair: 'BTC/USDT',
      side,
      type,
      quantity: qty,
      limitPrice: type === 'limit' ? parseFloat(limitPrice) || undefined : undefined,
      takerFeeBps: 0.1,
      latencyMs: currentRank?.latencyMs ?? 0,
      placedAt: Date.now(),
      status: 'pending',
      filledQty: 0,
      avgFillPrice: 0,
      pnl: 0,
      netPct: 0,
      filledAt: null,
    };
    tradingStore.pushOrder(order);
    tradingStore.setPlacing(true);
    try {
      const res = await fetch('/api/trades', {
        method: 'POST',
        headers: { 'Content': 'application/json' },
        body: JSON.stringify(body),
      });
      if (res.ok) {
        const placed = await res.json();

        // TradesController echoes only the Order (no fill/pnl/avgFillPrice).
        // Re-fetch the canonical order from the execution endpoint so the
        // row shows the real post-execution state from Binance.
        const refreshed = await fetch(`/api/execution/orders/${placed.id ?? requestId}`, { cache: 'no-store' }).then((r) => r.json()).catch(() => placed);
        const source = refreshed?.order ?? refreshed ?? placed;
        tradingStore.updateOrder(requestId, {
          status: (source as { status?: string }).status ?? 'submitted',
          filledQty: (source as { filledSize?: number }).filledSize ?? 0,
          avgFillPrice: (source as { avgFillPrice?: number }).avgFillPrice ?? 0,
          latencyMs: currentRank?.latencyMs ?? 0,
          filledAt: (source as { filledSize?: number }).filledSize && (source as { filledSize?: number }).filledSize >= qty ? Date.now() : null,
        });
        setToast({
          id: crypto.randomUUID(),
          kind: 'success',
          message: `Order placed: ${(placed?.id ?? requestId).slice(0, 8)} on ${EXCHANGE_META[exchange]?.label ?? exchange}`,
          ts: Date.now(),
        });
        setQuantity('');
        setLimitPrice('');
      } else {
        const err = await res.json().catch(() => ({}));
        tradingStore.updateOrder(requestId, { status: 'failed', error: (err as { error?: string }).error ?? 'Order failed' });
        setToast({ id: crypto.randomUUID(), kind: 'error', message: (err as { error?: string }).error ?? 'Order failed', ts: Date.now() });
      }
    } catch {
      tradingStore.updateOrder(requestId, { status: 'failed', error: 'Network error placing order' });
      setToast({ id: crypto.randomUUID(), kind: 'error', message: 'Network error placing order', ts: Date.now() });
    } finally {
      tradingStore.setPlacing(false);
    }
  }, [exchange, side, type, quantity, limitPrice, setToast, currentRank]);

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>Place Order</span>
        {toast && (
          <span
            className={
              styles.pill +
              ' ' +
              (toast.kind === 'success' ? styles.pillLive : styles.pillDown)
            }
          >
            {toast.message}
          </span>
        )}
      </div>
      <div className={styles.orderForm}>
        {/* Live-connection banner — visible once the backend strategy probe resolves. */}
        <ConnectionBanner status={connectionStatus} />

        {/* Auto-select toggle */}
        <div className={styles.autoSelectRow}>
          <label className={styles.autoSelectLabel}>
            <input
              type="checkbox"
              checked={autoSelect}
              onChange={(e) => setAutoSelect(e.target.checked)}
              className={styles.checkbox}
            />
            <span className={styles.autoSelectText}>
              Auto-select fastest venue
              {fastestHealthy && (
                <span style={{ color: 'var(--text-faint)', marginLeft: 6 }}>
                  ({EXCHANGE_META[fastestHealthy.exchange]?.label} · {fastestHealthy.latencyMs.toFixed(0)}ms)
                </span>
              )}
            </span>
          </label>
        </div>

        {/* Exchange selector with latency badges */}
        <label className={styles.formLabel}>Exchange</label>
        <div className={styles.chipRow}>
          {EXCHANGE_ORDER.map((key) => {
            const meta = EXCHANGE_META[key];
            const rank = ranks.find((r) => r.exchange === key);
            const isActive = exchange === key;
            return (
              <button
                key={key}
                className={`${styles.chip} ${isActive ? styles.chipActive : ''}`}
                style={
                  isActive
                    ? { borderColor: meta.color, background: `${meta.color}18`, color: meta.color }
                    : undefined
                }
                onClick={() => { setExchange(key); if (autoSelect) setAutoSelect(false); }}
              >
                <span>{meta.label}</span>
                {rank && rank.status !== 'down' && (
                  <LatencyBadge rank={rank} compact />
                )}
                {rank && rank.status === 'down' && (
                  <span className={styles.latPill} style={{ background: 'var(--red-dim)', color: 'var(--red)', borderColor: 'var(--red)', fontSize: 9 }}>
                    DOWN
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Current selection latency detail */}
        {currentRank && currentRank.status !== 'down' && (
          <div className={styles.latencyDetailBar}>
            <span style={{ color: 'var(--text-dim)', fontSize: 11 }}>
              {EXCHANGE_META[currentRank.exchange]?.label} latency:{' '}
              <strong style={{ color: currentRank.color }}>{currentRank.latencyMs.toFixed(1)}ms</strong>
              {currentRank.rank > 1 && (
                <span style={{ color: 'var(--text-faint)', marginLeft: 6 }}>
                  (+{currentRank.deltaFromBest.toFixed(1)}ms slower than fastest)
                </span>
              )}
              {currentRank.rank === 1 && (
                <span style={{ color: 'var(--green)', marginLeft: 6 }}>· fastest</span>
              )}
            </span>
          </div>
        )}

        {/* Side selector */}
        <label className={styles.formLabel}>Side</label>
        <div className={styles.chipRow}>
          {SIDE_OPTS.map(({ v, label }) => (
            <button
              key={v}
              className={`${styles.chip} ${side === v ? styles.chipActive : ''}`}
              style={
                side === v
                  ? { borderColor: v === 'buy' ? 'var(--green)' : 'var(--red)', background: v === 'buy' ? 'var(--green-dim)' : 'var(--red-dim)', color: v === 'buy' ? 'var(--green)' : 'var(--red)' }
                  : undefined
              }
              onClick={() => setSide(v)}
            >
              {label}
            </button>
          ))}
        </div>

        {/* Type selector */}
        <label className={styles.formLabel}>Order Type</label>
        <div className={styles.chipRow}>
          {TYPE_OPTS.map((t) => (
            <button
              key={t}
              className={`${styles.chip} ${type === t ? styles.chipActive : ''}`}
              onClick={() => setType(t)}
            >
              {t === 'market' ? 'Market' : 'Limit'}
            </button>
          ))}
        </div>

        {/* Size input */}
        <label className={styles.formLabel}>Size (base asset)</label>
        <input
          className={styles.field}
          type="number"
          step="any"
          min="0"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          placeholder="0.001"
        />

        {/* Limit price (conditional) */}
        {type === 'limit' && (
          <>
            <label className={styles.formLabel}>Limit Price (quote)</label>
            <input
              className={styles.field}
              type="number"
              step="any"
              min="0"
              value={limitPrice}
              onChange={(e) => setLimitPrice(e.target.value)}
              placeholder="Price"
            />
          </>
        )}

        <button
          className={`${styles.btnPrimary} ${isPlacing || connectionStatus !== 'live' ? styles.btnDisabled : ''}`}
          disabled={isPlacing || connectionStatus !== 'live'}
          onClick={place}
          style={{
            background: connectionStatus === 'live'
              ? (side === 'buy' ? 'var(--green)' : 'var(--red)')
              : 'var(--text-faint)',
            color: '#fff',
            opacity: connectionStatus === 'live' ? 1 : 0.5,
          }}
        >
          {connectionStatus !== 'live'
            ? 'Connect Exchange to Trade'
            : isPlacing
              ? 'Placing…'
              : side === 'buy'
                ? 'Buy'
                : 'Sell'}
        </button>
      </div>
    </div>
  );
}

export const OrderPanel = memo(OrderPanelBase);
