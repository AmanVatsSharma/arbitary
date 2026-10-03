'use client';

import { memo, useEffect, useState } from 'react';
import styles from './TradeHistory.module.css';

interface Balance {
    asset: string;
    free: number;
    locked: number;
}

interface MyTrade {
    id: string;
    orderId: string;
    price: number;
    qty: number;
    quoteQty: number;
    commission: number;
    commissionAsset: string;
    side: 'buy' | 'sell';
    time: string;
}

interface OpenOrder {
    id: string;
    symbol?: string;
    side: string;
    type: string;
    size: number;
    price?: number;
    status: string;
}

const fmtNum = (n: number, digits = 6) =>
    n.toLocaleString('en-US', { maximumFractionDigits: digits });

const fmtClock = (iso: string) => {
    const d = new Date(iso);
    return isNaN(d.getTime()) ? '—' : d.toLocaleTimeString('en-GB', { hour12: false });
};

function BinancePanelBase() {
    const [balances, setBalances] = useState<Balance[]>([]);
    const [trades, setTrades] = useState<MyTrade[]>([]);
    const [openOrders, setOpenOrders] = useState<OpenOrder[]>([]);
    const [connected, setConnected] = useState(false);
    const [loading, setLoading] = useState(true);

    useEffect(() => {
        let active = true;

        const fetchAll = async () => {
            try {
                const [accRes, tradesRes, ordersRes] = await Promise.all([
                    fetch('/api/execution/account'),
                    fetch('/api/execution/my-trades?limit=20'),
                    fetch('/api/trades'),
                ]);

                if (active && accRes.ok) {
                    const data = await accRes.json();
                    if (Array.isArray(data) && data.length > 0) {
                        setBalances(data);
                        setConnected(true);
                    } else if (Array.isArray(data)) {
                        setBalances([]);
                        setConnected(false);
                    }
                } else if (active && accRes.status === 503) {
                    setConnected(false);
                }

                if (active && tradesRes.ok) {
                    const data = await tradesRes.json();
                    if (Array.isArray(data)) setTrades(data);
                }

                if (active && ordersRes.ok) {
                    const data = await ordersRes.json();
                    if (Array.isArray(data)) setOpenOrders(data);
                }
            } catch {
                /* silent */
            } finally {
                if (active) setLoading(false);
            }
        };

        fetchAll();
        const id = setInterval(fetchAll, 5_000);
        return () => {
            active = false;
            clearInterval(id);
        };
    }, []);

    const usdt = balances.find((b) => b.asset === 'USDT');
    const btc = balances.find((b) => b.asset === 'BTC');

    return (
        <div className={styles.panel}>
            <div className={styles.panelHead}>
                <span className={styles.panelTitle}>🏦 Binance Account (Live)</span>
                <span
                    className={styles.muted}
                    style={{
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        color: connected ? 'var(--green)' : 'var(--yellow)',
                    }}
                >
                    <span
                        style={{
                            width: 8,
                            height: 8,
                            borderRadius: '50%',
                            background: connected ? 'var(--green)' : 'var(--yellow)',
                            boxShadow: `0 0 6px ${connected ? 'var(--green)' : 'var(--yellow)'}`,
                        }}
                    />
                    {connected ? 'API Connected' : 'API Keys Required'}
                </span>
            </div>

            {!connected && !loading && (
                <div
                    style={{
                        padding: '10px 14px',
                        marginBottom: 12,
                        borderRadius: 8,
                        background: 'rgba(251, 191, 36, 0.08)',
                        border: '1px solid rgba(251, 191, 36, 0.25)',
                        color: 'var(--yellow)',
                        fontSize: 12,
                    }}
                >
                    Connect your Binance keys to see your wallet, open orders, and trade history here —
                    everything you'd see on the Binance panel, live in this dashboard.
                    <div style={{ marginTop: 6, fontFamily: 'monospace', fontSize: 11, opacity: 0.85 }}>
                        POST /api/execution/config &#123;"apiKey":"...","apiSecret":"..."&#125;
                    </div>
                </div>
            )}

            {/* Wallet summary */}
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(140px, 1fr))', gap: 10, marginBottom: 14 }}>
                <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(59, 130, 246, 0.08)', border: '1px solid rgba(59, 130, 246, 0.2)' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5 }}>USDT Balance</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--accent-info)' }}>
                        {usdt ? fmtNum(usdt.free + usdt.locked, 2) : '—'}
                    </div>
                    {usdt && usdt.locked > 0 && <div style={{ fontSize: 10, color: 'var(--yellow)' }}>{fmtNum(usdt.locked, 2)} locked</div>}
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(168, 85, 247, 0.08)', border: '1px solid rgba(168, 85, 247, 0.2)' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5 }}>BTC Balance</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--accent-purple)' }}>
                        {btc ? fmtNum(btc.free + btc.locked, 6) : '—'}
                    </div>
                    {btc && btc.locked > 0 && <div style={{ fontSize: 10, color: 'var(--yellow)' }}>{fmtNum(btc.locked, 6)} locked</div>}
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(74, 222, 128, 0.08)', border: '1px solid rgba(74, 222, 128, 0.2)' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Open Orders</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--green)' }}>{openOrders.length}</div>
                </div>
                <div style={{ padding: '10px 12px', borderRadius: 8, background: 'rgba(251, 146, 60, 0.08)', border: '1px solid rgba(251, 146, 60, 0.2)' }}>
                    <div style={{ fontSize: 10, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5 }}>Executed Trades</div>
                    <div style={{ fontSize: 18, fontWeight: 700, color: 'var(--orange)' }}>{trades.length}</div>
                </div>
            </div>

            {/* All balances table */}
            {balances.length > 0 && (
                <div style={{ marginBottom: 14 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                        All Wallet Balances
                    </div>
                    <div className={styles.tableWrap}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>Asset</th>
                                    <th style={{ textAlign: 'right' }}>Free</th>
                                    <th style={{ textAlign: 'right' }}>Locked</th>
                                    <th style={{ textAlign: 'right' }}>Total</th>
                                </tr>
                            </thead>
                            <tbody>
                                {balances.map((b) => (
                                    <tr key={b.asset}>
                                        <td className={styles.mono} style={{ fontWeight: 600 }}>{b.asset}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>{fmtNum(b.free)}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>{fmtNum(b.locked)}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>{fmtNum(b.free + b.locked)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                </div>
            )}

            {/* Open orders */}
            <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                    Open Orders (from Binance)
                </div>
                {openOrders.length === 0 ? (
                    <div className={styles.muted} style={{ fontSize: 12, padding: '8px 0' }}>No open orders on Binance</div>
                ) : (
                    <div className={styles.tableWrap}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>Order ID</th>
                                    <th>Symbol</th>
                                    <th>Side</th>
                                    <th>Type</th>
                                    <th style={{ textAlign: 'right' }}>Size</th>
                                    <th style={{ textAlign: 'right' }}>Price</th>
                                    <th>Status</th>
                                </tr>
                            </thead>
                            <tbody>
                                {openOrders.map((o) => (
                                    <tr key={o.id}>
                                        <td className={styles.mono} style={{ fontSize: 11 }}>{o.id.slice(0, 12)}</td>
                                        <td className={styles.mono}>{o.symbol ?? 'BTCUSDT'}</td>
                                        <td className={o.side === 'buy' || o.side === 'BUY' ? styles.cellGood : styles.cellBad}>
                                            {String(o.side).toUpperCase()}
                                        </td>
                                        <td>{o.type}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>{fmtNum(o.size)}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>{o.price ? `$${fmtNum(o.price, 2)}` : 'market'}</td>
                                        <td>
                                            <span className={styles.pill + ' ' + styles.pillWarn}>{o.status}</span>
                                        </td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>

            {/* Trade history */}
            <div>
                <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-faint)', textTransform: 'uppercase', letterSpacing: 0.5, marginBottom: 6 }}>
                    Trade History (from Binance)
                </div>
                {trades.length === 0 ? (
                    <div className={styles.muted} style={{ fontSize: 12, padding: '8px 0' }}>
                        No executed trades yet — place an order from the Execute tab
                    </div>
                ) : (
                    <div className={styles.tableWrap}>
                        <table className={styles.table}>
                            <thead>
                                <tr>
                                    <th>Time</th>
                                    <th>Side</th>
                                    <th style={{ textAlign: 'right' }}>Price</th>
                                    <th style={{ textAlign: 'right' }}>Qty</th>
                                    <th style={{ textAlign: 'right' }}>Total</th>
                                    <th style={{ textAlign: 'right' }}>Fee</th>
                                    <th>Order ID</th>
                                </tr>
                            </thead>
                            <tbody>
                                {trades.map((t) => (
                                    <tr key={t.id}>
                                        <td className={styles.mono} style={{ fontSize: 11, color: 'var(--text-faint)' }}>{fmtClock(t.time)}</td>
                                        <td className={t.side === 'buy' ? styles.cellGood : styles.cellBad}>{t.side.toUpperCase()}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>${fmtNum(t.price, 2)}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>{fmtNum(t.qty)}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>${fmtNum(t.quoteQty, 2)}</td>
                                        <td style={{ textAlign: 'right' }} className={styles.mono}>
                                            {fmtNum(t.commission)} {t.commissionAsset}
                                        </td>
                                        <td className={styles.mono} style={{ fontSize: 11 }}>{t.orderId.slice(0, 10)}</td>
                                    </tr>
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
            </div>
        </div>
    );
}

export const BinancePanel = memo(BinancePanelBase);
