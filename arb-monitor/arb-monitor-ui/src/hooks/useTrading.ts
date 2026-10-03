'use client';

import { useEffect, useCallback } from 'react';
import { tradingStore, useTradingState } from '../lib/trading-store';
import type { OrderRequest } from '../lib/trading-store';

const REFRESH_MS = 2_000;

export function useOrders() {
  const orders = useTradingState((s) => s.orders);
  const cancelTarget = useTradingState((s) => s.cancelTarget);
  const isPlacing = useTradingState((s) => s.isPlacing);

  const fetchOrders = useCallback(async () => {
    try {
      const res = await fetch('/api/trades');
      if (res.ok) {
        const data = (await res.json()) as OrderRequest[];
        for (const o of data) {
          tradingStore.pushOrder(o);
        }
      }
    } catch {
      /* silent */
    }
  }, []);

  useEffect(() => {
    fetchOrders();
    const id = setInterval(fetchOrders, REFRESH_MS);
    return () => clearInterval(id);
  }, [fetchOrders]);

  const cancelOrder = useCallback(
    async (orderId: string) => {
      tradingStore.setCancelTarget(orderId);
      try {
        const res = await fetch(`/api/trades?orderId=${encodeURIComponent(orderId)}`, {
          method: 'DELETE',
        });
        if (res.ok) {
          tradingStore.setToast({ id: crypto.randomUUID(), kind: 'success', message: `Order ${orderId.slice(0, 8)} cancelled`, ts: Date.now() });
          fetchOrders();
        } else {
          const err = await res.json().catch(() => ({}));
          tradingStore.setToast({ id: crypto.randomUUID(), kind: 'error', message: (err as { error?: string }).error ?? 'Cancel failed', ts: Date.now() });
        }
      } catch {
        tradingStore.setToast({ id: crypto.randomUUID(), kind: 'error', message: 'Cancel failed — network error', ts: Date.now() });
      } finally {
        tradingStore.setCancelTarget(null);
      }
    },
    [fetchOrders],
  );

  return { orders, cancelOrder, cancelTarget, refreshOrders: fetchOrders };
}

export function useAutoTradeConfig() {
  const config = useTradingState((s) => s.autoTrade);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/auto-trade');
        if (active && res.ok) {
          const data = await res.json();
          if (data && typeof data === 'object') {
            tradingStore.setAutoTrade(data as Partial<typeof config>);
          }
        }
      } catch { /* silent */ }
    })();
    return () => { active = false; };
  }, []);

  const updateConfig = useCallback(
    async (patch: Record<string, unknown>) => {
      try {
        const res = await fetch('/api/auto-trade', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(patch),
        });
        if (res.ok) {
          const data = await res.json();
          if (data && typeof data === 'object') {
            tradingStore.setAutoTrade(data as Partial<typeof config>);
          }
        }
      } catch { /* silent */ }
    },
    [],
  );

  return { config, updateConfig };
}

export function usePnL() {
  const pnlSummary = useTradingState((s) => s.pnlSummary);

  useEffect(() => {
    let active = true;
    const fetchPnl = async (): Promise<void> => {
      try {
        const pnlRes = await fetch('/api/reports?action=summary');
        if (active && pnlRes.ok) {
          const data = await pnlRes.json() as {
            sessionStats?: { trades: number; wins: number; losses: number; grossPnl: number; netPnl: number } | null;
          };
          if (data.sessionStats) {
            tradingStore.setSessionStats(data.sessionStats);
          }
        }
      } catch { /* silent */ }
    };
    fetchPnl();
    const id = setInterval(() => fetchPnl(), REFRESH_MS);
    return () => { active = false; clearInterval(id); };
  }, []);
}

export function useTradeReport() {
  const report = useTradingState((s) => s.tradeReport);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/reports?action=trades');
        if (active && res.ok) {
          const data = await res.json();
          tradingStore.setTradeReport(data as typeof report);
        }
      } catch { /* silent */ }
    })();
    return () => { active = false; };
  }, []);

  return { report };
}

export function useSpreadReport() {
  const spread = useTradingState((s) => s.spreadReport);

  useEffect(() => {
    let active = true;
    (async () => {
      try {
        const res = await fetch('/api/reports?action=spreads');
        if (active && res.ok) {
          tradingStore.setSpreadReport(await res.json() as typeof spread);
        }
      } catch { /* silent */ }
    })();
    return () => { active = false; };
  }, []);

  return { spread };
}
