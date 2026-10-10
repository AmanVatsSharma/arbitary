'use client';

import type { ExchangeType } from '@arb-monitor/shared-types';
import { useInstrument } from '../../hooks/useInstruments';
import { useStats24h } from '../../hooks/useMarketData';
import { fmtMoneyWhole } from '../../lib/format';
import { fmtBps, fmtInstrumentPrice, instrumentPrice } from '../../lib/instruments';
import chart from '../chart/chart.module.css';

/** The strip above the chart: last price, the 24 hour change, high, low, volume and the current spread. */
export function MarketStats({ exchange, symbol }: { exchange: ExchangeType; symbol: string }) {
  const instrument = useInstrument(exchange, symbol);
  const stats = useStats24h(exchange, symbol);
  const info = instrument.info;
  const live = instrumentPrice(info, 'buy', instrument.sincePollMs());
  const last = info && info.bid !== null && info.ask !== null && live ? (info.bid + info.ask) / 2 : (stats?.close ?? null);
  const up = (stats?.change ?? 0) >= 0;

  return (
    <div className={chart.stats} aria-label={`${symbol} on ${exchange}: market statistics`}>
      <span className={`${chart.statLast} num ${stats ? (up ? 'buy' : 'sell') : ''}`}>{last !== null ? fmtInstrumentPrice(last) : '-'}</span>
      <div className={chart.stat}>
        <span className={chart.statLabel}>24h change</span>
        <span className={`num ${stats ? (up ? 'buy' : 'sell') : ''}`}>{stats ? `${up ? '+' : ''}${stats.changePct.toFixed(2)}%` : '-'}</span>
      </div>
      <div className={chart.stat}>
        <span className={chart.statLabel}>24h high</span>
        <span className="num">{stats ? fmtInstrumentPrice(stats.high) : '-'}</span>
      </div>
      <div className={chart.stat}>
        <span className={chart.statLabel}>24h low</span>
        <span className="num">{stats ? fmtInstrumentPrice(stats.low) : '-'}</span>
      </div>
      <div className={chart.stat}>
        <span className={chart.statLabel}>24h volume (USDT)</span>
        <span className="num">{info && info.volume24hUsd !== null ? fmtMoneyWhole(info.volume24hUsd) : '-'}</span>
      </div>
      <div className={chart.stat}>
        <span className={chart.statLabel}>Spread</span>
        <span className="num">{info ? fmtBps(info.spreadBps) : '-'}</span>
      </div>
    </div>
  );
}
