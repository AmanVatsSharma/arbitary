import type { ShadowRecord, TraderTrade } from '@arb-monitor/shared-types';
import { shadowCsv, toCsv, tradesCsv } from './csv';

describe('toCsv', () => {
  it('writes a header, one line per row, and Windows line ends', () => {
    expect(toCsv(['a', 'b'], [[1, 'x'], [2, 'y']])).toBe('a,b\r\n1,x\r\n2,y\r\n');
  });

  it('quotes cells with commas, quotes or line breaks, doubling the quotes', () => {
    expect(toCsv(['n'], [['a,b'], ['say "hi"'], ['two\nlines']])).toBe('n\r\n"a,b"\r\n"say ""hi"""\r\n"two\nlines"\r\n');
  });

  it('writes an empty cell for null and undefined, and plain numbers for numbers', () => {
    expect(toCsv(['a', 'b', 'c'], [[null, undefined, 0.5]])).toBe('a,b,c\r\n,,0.5\r\n');
  });

  it('defuses cells a spreadsheet would run as a formula', () => {
    expect(toCsv(['n'], [['=SUM(A1)'], ['+1'], ['-1'], ['@x']])).toBe("n\r\n'=SUM(A1)\r\n'+1\r\n'-1\r\n'@x\r\n");
    expect(toCsv(['n'], [[-1.5]])).toBe('n\r\n-1.5\r\n'); // a real negative number stays a number
  });
});

describe('shadowCsv', () => {
  const rec: ShadowRecord = {
    id: 'sh1', symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', openedAt: Date.UTC(2026, 9, 11, 10, 0, 0), lastSeenAt: Date.UTC(2026, 9, 11, 10, 0, 3), closedAt: Date.UTC(2026, 9, 11, 10, 0, 6),
    lifetimeMs: 3000, scans: 2, netBpsAtOpen: 4.2, peakNetBps: 6.1, buyAskAtOpen: 99.95, sellBidAtOpen: 100.5, sizedQty: null, sizedNotionalUsd: null, expectedProfitUsd: null, buyRttMs: 140, sellRttMs: 13,
  };

  it('has a readable header and one line per record, with ISO times and blanks for unknowns', () => {
    const [head, line] = shadowCsv([rec]).split('\r\n');
    expect(head).toBe('opened_utc,closed_utc,symbol,buy_exchange,sell_exchange,lifetime_ms,scans,net_bps_open,peak_net_bps,buy_ask,sell_bid,size_qty,size_usd,expected_profit_usd,buy_rtt_ms,sell_rtt_ms');
    expect(line).toBe('2026-10-11T10:00:00.000Z,2026-10-11T10:00:06.000Z,XYZUSDT,kucoin,mexc,3000,2,4.2,6.1,99.95,100.5,,,,140,13');
  });
});

describe('tradesCsv', () => {
  const t: TraderTrade = {
    id: 'tr1', mode: 'live', at: Date.UTC(2026, 9, 11, 10, 0, 0), symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', qty: 5, notionalUsd: 500, expectedNetBps: 38.9,
    expectedProfitUsd: 1.9, realizedProfitUsd: 1.7, status: 'filled_both', latencyMs: 640, buyOrderId: 'o1', sellOrderId: 'o2', note: 'It said "ok", fine',
  };

  it('has the trade, what was expected, what was made, and the note quoted', () => {
    const [head, line] = tradesCsv([t]).split('\r\n');
    expect(head).toBe('time_utc,mode,symbol,buy_exchange,sell_exchange,qty,notional_usd,expected_net_bps,expected_profit_usd,realized_profit_usd,status,latency_ms,buy_order_id,sell_order_id,note');
    expect(line).toBe('2026-10-11T10:00:00.000Z,live,XYZUSDT,kucoin,mexc,5,500,38.9,1.9,1.7,filled_both,640,o1,o2,"It said ""ok"", fine"');
  });
});
