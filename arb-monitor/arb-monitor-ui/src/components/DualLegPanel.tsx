'use client';

import { useState, useCallback, useEffect, useMemo } from 'react';
import type { OrderRequest } from '@/lib/trading-store';
import { tradingStore } from '@/lib/trading-store';
import { useLiveLatencyRanks } from '../hooks/useLiveLatencyRanks';
import { EXCHANGE_META, EXCHANGE_ORDER } from './exchange-meta';
import styles from './DualLegPanel.module.css';

const PAIRS = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'BNBUSDT'];

type Leg = { exchange: string; side: 'buy' | 'sell' };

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

export function DualLegPanel() {
  const [legA, setLegA] = useState<Leg>({ exchange: 'binance', side: 'buy' });
  const [legB, setLegB] = useState<Leg>({ exchange: 'okx', side: 'sell' });
  const [pair, setPair] = useState('BTCUSDT');
  const [qty, setQty] = useState('0.001');
  const [isPlacing, setIsPlacing] = useState(false);
  const [autoSelect, setAutoSelect] = useState(true);

  const ranks = useLiveLatencyRanks();
  const fastestHealthy = useMemo(
    () => ranks.find((r) => r.status !== 'down' && r.rank === 1) ?? null,
    [ranks],
  );

  // Auto-select fastest healthy exchanges for each leg (prefer distinct venues)
  useEffect(() => {
    if (!autoSelect || !fastestHealthy) return;

    const healthyExchanges = ranks
      .filter((r) => r.status !== 'down')
      .sort((a, b) => a.rank - b.rank)
      .map((r) => r.exchange);

    if (healthyExchanges.length >= 2) {
      // Leg A gets the fastest; Leg B gets the second-fastest (distinct venue)
      if (legA.exchange !== healthyExchanges[0]) {
        setLegA({ ...legA, exchange: healthyExchanges[0] });
      }
      if (legB.exchange !== healthyExchanges[1]) {
        setLegB({ ...legB, exchange: healthyExchanges[1] });
      }
    }
  }, [autoSelect, fastestHealthy, ranks, legA.exchange, legB.exchange]);

  const legARank = useMemo(() => ranks.find((r) => r.exchange === legA.exchange) ?? null, [ranks, legA.exchange]);
  const legBRank = useMemo(() => ranks.find((r) => r.exchange === legB.exchange) ?? null, [ranks, legB.exchange]);

  const handleSubmit = useCallback(
    async (e: React.FormEvent) => {
      e.preventDefault();
      if (isPlacing) return;

      setIsPlacing(true);
      const id = crypto.randomUUID();
      const order: OrderRequest = {
        id,
        exchange: `${legA.exchange}→${legB.exchange}`,
        pair,
        side: legA.side,
        type: 'market',
        quantity: parseFloat(qty) || 0,
        takerFeeBps: 0.1,
        latencyMs: Math.max(legARank?.latencyMs ?? 0, legBRank?.latencyMs ?? 0),
        placedAt: Date.now(),
        status: 'pending',
        netPct: 0,
        pnl: 0,
        filledQty: 0,
        avgFillPrice: 0,
        filledAt: null,
        route: `Dual: ${legA.side.toUpperCase()} ${pair} @ ${legA.exchange} → ${legB.side.toUpperCase()} ${pair} @ ${legB.exchange}`,
      };

      tradingStore.pushOrder(order);

      try {
        const res = await fetch('/api/trades', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ ...order, legA, legB }),
        });
        if (res.ok) {
          tradingStore.updateOrder(id, { status: 'submitted' });
        } else {
          tradingStore.updateOrder(id, { status: 'failed', error: 'Order rejected' });
        }
      } catch {
        tradingStore.updateOrder(id, { status: 'failed', error: 'Network error' });
      } finally {
        setIsPlacing(false);
      }
    },
    [legA, legB, pair, qty, isPlacing, legARank, legBRank],
  );

  const renderLegChips = (leg: Leg, setLeg: (l: Leg) => void, label: string, excludeExchange?: string) => (
    <>
      <span className={styles.label}>{label}</span>
      <div className={styles.chipRow}>
        {EXCHANGE_ORDER.map((ex) => {
          if (excludeExchange && ex === excludeExchange) return null;
          const meta = EXCHANGE_META[ex];
          const rank = ranks.find((r) => r.exchange === ex);
          const isActive = leg.exchange === ex;
          return (
            <button
              key={ex}
              className={`${styles.chip} ${isActive ? styles.chipActive : ''}`}
              style={
                isActive
                  ? { borderColor: meta.color, background: `${meta.color}18`, color: meta.color }
                  : undefined
              }
              onClick={() => { setLeg({ ...leg, exchange: ex }); if (autoSelect) setAutoSelect(false); }}
            >
              <span>{meta.label}</span>
              {rank && rank.status !== 'down' && <LatencyBadge rank={rank} compact />}
              {rank && rank.status === 'down' && (
                <span className={styles.latPill} style={{ background: 'var(--red-dim)', color: 'var(--red)', borderColor: 'var(--red)', fontSize: 9 }}>
                  DOWN
                </span>
              )}
            </button>
          );
        })}
      </div>
    </>
  );

  return (
    <div className={styles.panel}>
      <div className={styles.panelHead}>
        <span className={styles.panelTitle}>⚡ Dual-Leg Execution</span>
        <span className={styles.hint}>Simultaneous buy-sell across venues</span>
      </div>
      <form className={styles.form} onSubmit={handleSubmit}>
        <div className={styles.row}>
          <label className={styles.field}>
            <span className={styles.label}>Pair</span>
            <select
              value={pair}
              onChange={(e) => setPair(e.target.value)}
              className={styles.select}
            >
              {PAIRS.map((p) => (
                <option key={p} value={p}>{p}</option>
              ))}
            </select>
          </label>
          <label className={styles.field}>
            <span className={styles.label}>Qty</span>
            <input
              className={styles.input}
              type="number"
              step="0.001"
              min="0.001"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
            />
          </label>
        </div>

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
              Auto-route to fastest distinct venues
              {fastestHealthy && ranks.filter((r) => r.status !== 'down').length >= 2 && (
                <span style={{ color: 'var(--text-faint)', marginLeft: 6 }}>
                  ({EXCHANGE_META[fastestHealthy.exchange]?.label} · {fastestHealthy.latencyMs.toFixed(0)}ms best)
                </span>
              )}
            </span>
          </label>
        </div>

        {/* Leg selectors with latency badges */}
        <div className={styles.legRow}>
          <div className={styles.legCol}>
            {renderLegChips(legA, setLegA, 'Leg A · Buy Exchange', legB.exchange)}
            {legARank && legARank.status !== 'down' && (
              <div className={styles.latencyBar}>
                <span style={{ color: 'var(--text-dim)', fontSize: 10 }}>
                  {EXCHANGE_META[legARank.exchange]?.label}:{' '}
                  <strong style={{ color: legARank.color }}>{legARank.latencyMs.toFixed(1)}ms</strong>
                  {legARank.rank === 1 && <span style={{ color: 'var(--green)', marginLeft: 4 }}>· fastest</span>}
                </span>
              </div>
            )}
          </div>
          <div className={styles.legCol}>
            {renderLegChips(legB, setLegB, 'Leg B · Sell Exchange', legA.exchange)}
            {legBRank && legBRank.status !== 'down' && (
              <div className={styles.latencyBar}>
                <span style={{ color: 'var(--text-dim)', fontSize: 10 }}>
                  {EXCHANGE_META[legBRank.exchange]?.label}:{' '}
                  <strong style={{ color: legBRank.color }}>{legBRank.latencyMs.toFixed(1)}ms</strong>
                  {legBRank.rank > 1 && (
                    <span style={{ color: 'var(--text-faint)', marginLeft: 4 }}>
                      (+{legBRank.deltaFromBest.toFixed(1)}ms)
                    </span>
                  )}
                </span>
              </div>
            )}
          </div>
        </div>

        <div className={styles.routePreview}>
          <span className={styles.routeText}>
            {legA.side.toUpperCase()} {pair} @ {legA.exchange} → {legB.side.toUpperCase()} {pair} @ {legB.exchange}
          </span>
          {legARank && legBRank && legARank.status !== 'down' && legBRank.status !== 'down' && (
            <span className={styles.routeLatency}>
              Est. leg latency: {Math.max(legARank.latencyMs, legBRank.latencyMs).toFixed(1)}ms
            </span>
          )}
        </div>

        <button
          type="submit"
          className={styles.submitBtn}
          disabled={isPlacing}
        >
          {isPlacing ? 'Placing Dual-Leg...' : '⚡ Execute Dual-Leg'}
        </button>
      </form>
    </div>
  );
}
