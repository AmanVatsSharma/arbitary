import type { ParsedQuote } from './tick';
import { readFields, readString } from './protobuf-lite';

/*
 * One parser per venue feed. Each takes a raw frame and returns the best bid/ask (plus the
 * exchange's own timestamp when the feed carries one), or null for anything that is not a quote:
 * acknowledgements, keepalive replies, malformed or truncated frames. A parser never throws.
 */

function quote(bid: unknown, ask: unknown, exchangeTs?: unknown): ParsedQuote | null {
  const b = Number(bid);
  const a = Number(ask);
  if (!Number.isFinite(b) || !Number.isFinite(a) || b <= 0 || a <= 0) return null;
  const ts = Number(exchangeTs);
  return Number.isFinite(ts) && ts > 0 ? { bid: b, ask: a, exchangeTs: ts } : { bid: b, ask: a };
}

function json(text: string): Record<string, any> | null {
  try {
    const v = JSON.parse(text);
    return v && typeof v === 'object' ? v : null;
  } catch {
    return null;
  }
}

/** Binance spot `<symbol>@bookTicker`: {"u","s","b","B","a","A"}. No exchange timestamp. */
export function parseBinanceBookTicker(data: string): ParsedQuote | null {
  const m = json(data);
  return m ? quote(m.b, m.a) : null;
}

/** OKX `bbo-tbt`: tick-by-tick best bid/offer, with the exchange `ts` in ms. */
export function parseOkxBbo(data: string): ParsedQuote | null {
  const m = json(data);
  const d = m?.data?.[0];
  if (!d) return null;
  return quote(d.bids?.[0]?.[0], d.asks?.[0]?.[0], d.ts);
}

/** KuCoin `/market/ticker:<pair>`: best bid/ask with the exchange `time` in ms. */
export function parseKucoinTicker(data: string): ParsedQuote | null {
  const m = json(data);
  if (!m || m.type !== 'message' || m.subject !== 'trade.ticker') return null;
  return quote(m.data?.bestBid, m.data?.bestAsk, m.data?.time);
}

/**
 * MEXC `spot@public.aggre.bookTicker.v3.api.pb`, protobuf. Field numbers observed on real frames:
 * wrapper: 1 channel, 3 symbol, 6 send time (ms), 315 body; body: 1 bid price, 2 bid qty, 3 ask
 * price, 4 ask qty (prices are decimal strings).
 */
export function parseMexcAggreBookTicker(data: Uint8Array): ParsedQuote | null {
  try {
    const wrapper = readFields(data);
    const body = wrapper.find((f) => f.field === 315)?.bytes;
    if (!body) return null;
    const fields = readFields(body);
    const sendTime = wrapper.find((f) => f.field === 6)?.num;
    return quote(
      readString(fields.find((f) => f.field === 1)),
      readString(fields.find((f) => f.field === 3)),
      sendTime,
    );
  } catch {
    return null;
  }
}
