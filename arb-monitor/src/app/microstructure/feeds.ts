import type { ExchangeType } from '@arb-monitor/shared-types';
import type { FeedSpec } from './feed-connection';
import { parseBinanceBookTicker, parseKucoinTicker, parseMexcAggreBookTicker, parseOkxBbo } from './parsers';

/*
 * Public market-data feeds for one instrument on each venue. Best bid/ask only, no keys, no
 * orders. Each venue's channel is the fastest public best-price stream it offers.
 */

export interface Instrument {
  base: string;
  quote: string;
}

type FetchLike = (url: string, init?: Record<string, unknown>) => Promise<{ ok: boolean; status: number; json(): Promise<any> }>;

export function createFeedSpecs(
  { base, quote }: Instrument,
  fetchImpl: FetchLike = (url, init) => fetch(url, init as RequestInit) as unknown as ReturnType<FetchLike>,
): Partial<Record<ExchangeType, FeedSpec>> {
  const compact = `${base}${quote}`; // BTCUSDT
  const dashed = `${base}-${quote}`; // BTC-USDT

  return {
    binance: {
      venue: 'binance',
      channel: 'bookTicker (every best-price change)',
      prepare: async () => ({
        url: `wss://stream.binance.com:9443/ws/${compact.toLowerCase()}@bookTicker`,
        subscribe: [],
      }),
      parse: (d) => (typeof d === 'string' ? parseBinanceBookTicker(d) : null),
    },

    okx: {
      venue: 'okx',
      channel: 'bbo-tbt (tick-by-tick best bid/offer)',
      prepare: async () => ({
        url: 'wss://ws.okx.com:8443/ws/v5/public',
        subscribe: [JSON.stringify({ op: 'subscribe', args: [{ channel: 'bbo-tbt', instId: dashed }] })],
        ping: 'ping',
        pingEveryMs: 20_000,
      }),
      parse: (d) => (typeof d === 'string' ? parseOkxBbo(d) : null),
    },

    kucoin: {
      venue: 'kucoin',
      channel: 'market ticker (best bid/ask pushes)',
      exchangeTsMeans: 'trade', // KuCoin's ticker `time` is the last trade, not the quote
      prepare: async () => {
        // KuCoin hands out a short-lived token and the server to connect to.
        const res = await fetchImpl('https://api.kucoin.com/api/v1/bullet-public', {
          method: 'POST',
          signal: AbortSignal.timeout(8_000),
        });
        if (!res.ok) throw new Error(`token request failed (HTTP ${res.status})`);
        const body = await res.json();
        const server = body?.data?.instanceServers?.[0];
        const token = body?.data?.token;
        if (!server?.endpoint || !token) throw new Error('unexpected token response');
        const id = `arb-${Date.now()}`;
        return {
          url: `${server.endpoint}?token=${encodeURIComponent(token)}&connectId=${id}`,
          subscribe: [
            JSON.stringify({ id, type: 'subscribe', topic: `/market/ticker:${dashed}`, privateChannel: false, response: true }),
          ],
          ping: JSON.stringify({ id, type: 'ping' }),
          pingEveryMs: Math.min(15_000, Math.floor((Number(server.pingInterval) || 18_000) * 0.8)),
        };
      },
      parse: (d) => (typeof d === 'string' ? parseKucoinTicker(d) : null),
    },

    mexc: {
      venue: 'mexc',
      channel: 'aggregated book ticker, batched every 100 ms',
      binary: true,
      cadenceFloorMs: 100,
      prepare: async () => ({
        url: 'wss://wbs-api.mexc.com/ws',
        subscribe: [JSON.stringify({ method: 'SUBSCRIPTION', params: [`spot@public.aggre.bookTicker.v3.api.pb@100ms@${compact}`] })],
        ping: JSON.stringify({ method: 'PING' }),
        pingEveryMs: 20_000,
      }),
      parse: (d) => (typeof d === 'string' ? null : parseMexcAggreBookTicker(d)),
    },
  };
}
