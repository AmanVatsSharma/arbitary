import type { ShadowRecord, TraderTrade } from '@arb-monitor/shared-types';

type Cell = string | number | null | undefined;

const iso = (ms: number): string => new Date(ms).toISOString();

function cell(v: Cell): string {
  if (v === null || v === undefined) return '';
  if (typeof v === 'number') return String(v);
  // A text that starts like a formula would be run by a spreadsheet: defuse it with a leading apostrophe.
  const text = /^[=+\-@]/.test(v) ? `'${v}` : v;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** A CSV file as text: a header line, one line per row, Windows line ends. */
export function toCsv(header: readonly string[], rows: ReadonlyArray<readonly Cell[]>): string {
  return [header.join(','), ...rows.map((r) => r.map(cell).join(','))].map((l) => `${l}\r\n`).join('');
}

export const shadowCsv = (records: readonly ShadowRecord[]): string =>
  toCsv(
    ['opened_utc', 'closed_utc', 'symbol', 'buy_exchange', 'sell_exchange', 'lifetime_ms', 'scans', 'net_bps_open', 'peak_net_bps', 'buy_ask', 'sell_bid', 'size_qty', 'size_usd', 'expected_profit_usd', 'buy_rtt_ms', 'sell_rtt_ms'],
    records.map((r) => [
      iso(r.openedAt), r.closedAt === null ? null : iso(r.closedAt), r.symbol, r.buyExchange, r.sellExchange, r.lifetimeMs, r.scans, r.netBpsAtOpen, r.peakNetBps,
      r.buyAskAtOpen, r.sellBidAtOpen, r.sizedQty, r.sizedNotionalUsd, r.expectedProfitUsd, r.buyRttMs, r.sellRttMs,
    ]),
  );

export const tradesCsv = (trades: readonly TraderTrade[]): string =>
  toCsv(
    ['time_utc', 'mode', 'symbol', 'buy_exchange', 'sell_exchange', 'qty', 'notional_usd', 'expected_net_bps', 'expected_profit_usd', 'realized_profit_usd', 'status', 'latency_ms', 'buy_order_id', 'sell_order_id', 'note'],
    trades.map((t) => [
      iso(t.at), t.mode, t.symbol, t.buyExchange, t.sellExchange, t.qty, t.notionalUsd, t.expectedNetBps, t.expectedProfitUsd, t.realizedProfitUsd, t.status, t.latencyMs, t.buyOrderId, t.sellOrderId, t.note,
    ]),
  );
