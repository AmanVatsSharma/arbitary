'use client';

import { useState, useEffect } from 'react';
import { QuotesMatrix } from '@/components/QuotesMatrix';
import { ArbOpportunities } from '@/components/ArbOpportunities';
import { OrderPanel } from '@/components/OrderPanel';
import { TradeHistory } from '@/components/TradeHistory';
import { BinancePanel } from '@/components/BinancePanel';
import { DualLegPanel } from '@/components/DualLegPanel';
import { AutoTradePanel } from '@/components/AutoTradePanel';
import { StatusBar } from '@/components/StatusBar';
import { useMarketStream } from '@/hooks/useMarketStream';
import { useOrders, usePnL } from '@/hooks/useTrading';
import { useDashboardState } from '@/lib/stream-store';
import { useTradingState } from '@/lib/trading-store';
import { fmtUSD } from '@/lib/format';

type Tab = 'market' | 'trade' | 'opportunities' | 'history' | 'binance';

const NAV_ITEMS: { id: Tab; icon: string; label: string }[] = [
  { id: 'market', icon: '📊', label: 'Market' },
  { id: 'opportunities', icon: '⚡', label: 'Arbitrage' },
  { id: 'trade', icon: '🔁', label: 'Execute' },
  { id: 'history', icon: '📋', label: 'History' },
  { id: 'binance', icon: '🏦', label: 'Binance' },
];

function KpiCard({ label, value, sub, color, pulse }: { label: string; value: string; sub?: string; color?: string; pulse?: boolean }) {
  return (
    <div className="kpi-card" style={{ '--kpi-color': color ?? 'var(--accent-primary)' } as React.CSSProperties}>
      <div className="kpi-label">{label}</div>
      <div className="kpi-value" style={{ color: color ?? 'var(--accent-primary)' }}>
        {pulse && <span className="kpi-pulse" />}
        {value}
      </div>
      {sub && <div className="kpi-sub">{sub}</div>}
    </div>
  );
}

export default function RootPage() {
  const [tab, setTab] = useState<Tab>('market');
  const [clock, setClock] = useState('');

  // Start the SSE stream — populates dashboardStore with live data
  useMarketStream();
  // Poll backend for open orders and PnL summary
  useOrders();
  usePnL();

  // Live data from SSE stream
  const opportunities = useDashboardState((s) => s.opportunities);
  const quotes = useDashboardState((s) => s.quotes);
  const connStatus = useDashboardState((s) => s.connection.status);

  // Trading state - use stable primitive/array refs, derive locally
  const orders = useTradingState((s) => s.orders);
  const pnl = useTradingState((s) => s.pnlSummary);

  const bestOpp = opportunities[0];
  const freshQuotes = quotes.filter((q) => Date.now() - q.receivedAt <= 6_000 && q.bid > 0);
  const openOrderCount = orders.filter(
    (o) => o.status === 'pending' || o.status === 'submitted',
  ).length;

  // Live clock
  useEffect(() => {
    const tick = () => setClock(new Date().toLocaleTimeString('en-GB', { hour12: false }));
    tick();
    const id = setInterval(tick, 1000);
    return () => clearInterval(id);
  }, []);

  const statusColor =
    connStatus === 'live' ? 'var(--green)' :
      connStatus === 'reconnecting' ? 'var(--yellow)' : 'var(--red)';

  return (
    <div className="root-layout">
      {/* ── Sidebar ── */}
      <aside className="sidebar">
        <div className="sidebar-brand">
          <div className="brand-icon">⚡</div>
          <div>
            <div className="brand-name">ARB<span>MONITOR</span></div>
            <div className="brand-sub">Cross-Exchange Terminal</div>
          </div>
        </div>

        <nav className="sidebar-nav">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              className={`nav-item ${tab === item.id ? 'nav-active' : ''}`}
              onClick={() => setTab(item.id)}
            >
              <span className="nav-icon">{item.icon}</span>
              <span className="nav-label">{item.label}</span>
              {item.id === 'opportunities' && opportunities.length > 0 && (
                <span className="nav-badge">{opportunities.length}</span>
              )}
            </button>
          ))}
        </nav>

        <div className="sidebar-footer">
          <div className="conn-row">
            <span className="conn-dot" style={{ background: statusColor, boxShadow: `0 0 6px ${statusColor}` }} />
            <span className="conn-label">{connStatus.toUpperCase()}</span>
          </div>
          <div className="clock">{clock}</div>
        </div>
      </aside>

      {/* ── Main ── */}
      <main className="main-area">
        <StatusBar />

        {/* ── KPI Strip ── */}
        <div className="kpi-strip">
          <KpiCard
            label="Best Spread"
            value={bestOpp ? `${bestOpp.netPct.toFixed(3)}%` : '—'}
            sub={bestOpp ? `${bestOpp.buyExchange} → ${bestOpp.sellExchange}` : 'scanning…'}
            color={bestOpp && bestOpp.netPct > 0 ? 'var(--green)' : 'var(--accent-primary)'}
            pulse={!!(bestOpp && bestOpp.netPct > 0)}
          />
          <KpiCard
            label="Live Venues"
            value={`${freshQuotes.length} / 4`}
            sub="exchanges online"
            color="var(--accent-info)"
          />
          <KpiCard
            label="Opportunities"
            value={String(opportunities.length)}
            sub={`${opportunities.filter(o => o.netPct > 0).length} net-positive`}
            color="var(--accent-purple)"
          />
          <KpiCard
            label="Session PnL"
            value={pnl.netPnl >= 0 ? `+${fmtUSD(pnl.netPnl)}` : fmtUSD(pnl.netPnl)}
            sub={`${pnl.totalTrades} trades · ${(pnl.winRate * 100).toFixed(0)}% win`}
            color={pnl.netPnl >= 0 ? 'var(--green)' : 'var(--red)'}
          />
          <KpiCard
            label="Open Orders"
            value={String(openOrderCount)}
            sub="active positions"
            color="var(--amber)"
          />
        </div>

        {/* ── Content ── */}
        <div className="content-area">
          {tab === 'market' && (
            <div className="page-grid-single animate-fadeIn">
              <QuotesMatrix />
            </div>
          )}

          {tab === 'opportunities' && (
            <div className="page-grid-single animate-fadeIn">
              <ArbOpportunities />
            </div>
          )}

          {tab === 'trade' && (
            <div className="trade-grid animate-fadeIn">
              <div className="trade-col-left">
                <OrderPanel />
                <div style={{ marginTop: 16 }}>
                  <DualLegPanel />
                </div>
              </div>
              <div className="trade-col-right">
                <AutoTradePanel />
              </div>
            </div>
          )}

          {tab === 'history' && (
            <div className="page-grid-single animate-fadeIn">
              <TradeHistory />
            </div>
          )}

          {tab === 'binance' && (
            <div className="page-grid-single animate-fadeIn">
              <BinancePanel />
            </div>
          )}
        </div>
      </main>
    </div>
  );
}
