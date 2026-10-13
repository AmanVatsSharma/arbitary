import { Logger } from '@nestjs/common';
import type { ExchangeType, InstrumentInfo, ShadowRecord } from '@arb-monitor/shared-types';
import { ScannerService, type ScannerOptions } from './scanner.service';

beforeAll(() => Logger.overrideLogger(false));

const FEES: Record<ExchangeType, number> = { binance: 10, okx: 10, kucoin: 10, mexc: 5, bitget: 10 };

function inst(exchange: ExchangeType, symbol: string, bid: number, ask: number, over: Partial<InstrumentInfo> = {}): InstrumentInfo {
  return { exchange, symbol, base: symbol.replace('USDT', ''), quote: 'USDT', bid, ask, spreadBps: ((ask - bid) / ((ask + bid) / 2)) * 1e4, volume24hUsd: 5_000_000, ageMs: 900, ...over };
}

/** A market where XYZ is cheap on kucoin and dear on mexc (profitable after fees), and BTC is not. */
function market(): Record<ExchangeType, InstrumentInfo[]> {
  return {
    binance: [inst('binance', 'XYZUSDT', 99.9, 100.0), inst('binance', 'BTCUSDT', 83026.15, 83026.16)],
    okx: [inst('okx', 'XYZUSDT', 100.1, 100.2)],
    kucoin: [inst('kucoin', 'XYZUSDT', 99.8, 99.95), inst('kucoin', 'BTCUSDT', 83027.2, 83027.3)],
    mexc: [inst('mexc', 'XYZUSDT', 100.5, 100.6), inst('mexc', 'BTCUSDT', 83030.54, 83030.55)],
    bitget: [],
  };
}

function make(over: Partial<ScannerOptions> = {}, data: Record<ExchangeType, InstrumentInfo[]> = market()) {
  const clock = { t: 1_000_000 };
  const state = { data };
  const instruments = { all: jest.fn((ex: ExchangeType) => state.data[ex] ?? []) };
  const marketData = {
    depth: jest.fn(async (p: { exchange: ExchangeType; symbol: string }) => {
      if (p.symbol !== 'XYZUSDT') throw new Error('no book');
      return p.exchange === 'kucoin'
        ? { asks: [[99.95, 5], [100.2, 10]], bids: [[99.8, 5]], at: clock.t }
        : { asks: [[100.6, 5]], bids: [[100.5, 4], [100.3, 6]], at: clock.t };
    }),
  };
  const saved: ShadowRecord[] = [];
  const db = { saveShadow: jest.fn(async (r: ShadowRecord) => void saved.push(r)), loadShadow: jest.fn(async () => [] as ShadowRecord[]) };
  const latency = { getLatest: () => [{ exchange: 'binance', latencyMs: 59 }, { exchange: 'okx', latencyMs: 140 }, { exchange: 'kucoin', latencyMs: 140 }, { exchange: 'mexc', latencyMs: 13 }, ] };
  const svc = new ScannerService(instruments as never, marketData as never, db as never, latency as never, {
    enabled: true, intervalMs: 3000, now: () => clock.t, feeBps: FEES, maxAgeMs: 10_000, minVolumeUsd: 250_000, maxGrossBps: 300, maxSpreadBps: 50, maxNotionalUsd: 1_000_000, depthCandidates: 8,
    ...over,
  });
  return { svc, clock, state, instruments, marketData, db, saved };
}

describe('ScannerService scan', () => {
  it('scans every symbol across the exchanges and ranks them by net gap', async () => {
    const { svc } = make();
    await svc.scan();
    const r = svc.opportunities({ limit: 50, minNetBps: -1000, includeFlagged: true });
    expect(r.symbolsScanned).toBe(2);
    expect(r.items.map((i) => i.symbol)).toEqual(['XYZUSDT', 'BTCUSDT']);
    expect(r.items[0]).toMatchObject({ buyExchange: 'kucoin', sellExchange: 'mexc' });
    expect(r.items[0].netBps).toBeCloseTo(40, 6);
    expect(r.items[1].netBps).toBeLessThan(-14); // BTC: fees eat the gap
    expect(r.profitableNow).toBe(1);
    expect(r.at).toBe(1_000_000);
  });

  it('reads the order books of the profitable candidates only, and sizes them from the books', async () => {
    const { svc, marketData } = make();
    await svc.scan();
    const calls = marketData.depth.mock.calls.map((c) => `${c[0].exchange}:${c[0].symbol}`).sort();
    expect(calls).toEqual(['kucoin:XYZUSDT', 'mexc:XYZUSDT']); // BTC is not profitable: no book read for it
    const xyz = svc.opportunities({ limit: 5, minNetBps: -1000, includeFlagged: true }).items[0];
    expect(xyz.sizing).toBeTruthy();
    // kucoin asks 99.95x5 then 100.2; mexc bids 100.5x4 then 100.3x6: 5 units at 99.95 sell into 4 at 100.5 and 1 at 100.3
    expect(xyz.sizing!.qty).toBeCloseTo(5, 6);
    expect(xyz.sizing!.netProfitUsd).toBeGreaterThan(0);
  });

  it('keeps an opportunity in the list, with no sizing, when its books cannot be read', async () => {
    const { svc, marketData } = make();
    marketData.depth.mockRejectedValue(new Error('429 busy'));
    await svc.scan();
    const xyz = svc.opportunities({ limit: 5, minNetBps: -1000, includeFlagged: true }).items[0];
    expect(xyz.symbol).toBe('XYZUSDT');
    expect(xyz.sizing).toBeNull();
  });

  it('hides flagged rows unless asked, filters by net gap and limits the count', async () => {
    const { svc, state } = make();
    state.data.okx.push(inst('okx', 'BADUSDT', 20, 20.1), ); // a 10 vs 20 "gap": two different assets
    state.data.binance.push(inst('binance', 'BADUSDT', 9.9, 10.0));
    await svc.scan();
    const clean = svc.opportunities({ limit: 50, minNetBps: -1000, includeFlagged: false });
    expect(clean.items.map((i) => i.symbol)).not.toContain('BADUSDT');
    const all = svc.opportunities({ limit: 50, minNetBps: -1000, includeFlagged: true });
    expect(all.items.find((i) => i.symbol === 'BADUSDT')?.flags).toContain('suspicious_gap');
    expect(svc.opportunities({ limit: 50, minNetBps: 0, includeFlagged: false }).items.map((i) => i.symbol)).toEqual(['XYZUSDT']);
    expect(svc.opportunities({ limit: 1, minNetBps: -1000, includeFlagged: true }).items).toHaveLength(1);
  });

  it('skips symbols that have no price yet and exchanges that have no catalog yet', async () => {
    const { svc, state } = make();
    state.data.okx = [inst('okx', 'XYZUSDT', 100.1, 100.2, { bid: null, ask: null, ageMs: null, spreadBps: null })];
    state.data.binance = [];
    await svc.scan();
    expect(svc.opportunities({ limit: 5, minNetBps: -1000, includeFlagged: true }).items[0]).toMatchObject({ buyExchange: 'kucoin', sellExchange: 'mexc' });
  });

  it('does not stack scans: a scan started while one runs shares it', async () => {
    const { svc, instruments } = make();
    await Promise.all([svc.scan(), svc.scan(), svc.scan()]);
    expect(instruments.all).toHaveBeenCalledTimes(5); // once per exchange (five now), for one scan
  });

  it('does nothing when switched off', async () => {
    const { svc, instruments } = make({ enabled: false });
    await svc.scan();
    expect(instruments.all).not.toHaveBeenCalled();
    expect(svc.status().enabled).toBe(false);
  });
});

describe('ScannerService shadow ledger', () => {
  it('opens a record for a profitable gap, with the round trips of both venues, and closes it when the gap goes', async () => {
    const { svc, clock, state, db, saved } = make();
    await svc.scan();
    let s = svc.shadow(50);
    expect(s.open).toHaveLength(1);
    expect(s.open[0]).toMatchObject({ symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', buyRttMs: 140, sellRttMs: 13, scans: 1 });
    expect(s.open[0].expectedProfitUsd).toBeGreaterThan(0);
    expect(s.summary.openNow).toBe(1);

    clock.t += 3000;
    await svc.scan();
    expect(svc.shadow(50).open[0]).toMatchObject({ scans: 2, lifetimeMs: 3000 });

    clock.t += 3000;
    state.data.mexc = state.data.mexc.map((i) => (i.symbol === 'XYZUSDT' ? inst('mexc', 'XYZUSDT', 99.9, 100.0) : i)); // the gap closes
    await svc.scan();
    s = svc.shadow(50);
    expect(s.open).toEqual([]);
    expect(s.recent).toHaveLength(1);
    expect(s.recent[0]).toMatchObject({ symbol: 'XYZUSDT', scans: 2, lifetimeMs: 3000 });
    expect(db.saveShadow).toHaveBeenCalledTimes(1);
    expect(saved[0].id).toBe(s.recent[0].id);
    expect(s.summary).toMatchObject({ count: 1, openNow: 0, seenMoreThanOnce: 1, outlivedRoundTrip: 1, scanIntervalMs: 3000 });
  });

  it('records no round trip when the latency probe has not answered yet', async () => {
    const { svc } = make();
    (svc as unknown as { latency: unknown }).latency = { getLatest: () => [{ exchange: 'kucoin', latencyMs: -1 }] };
    await svc.scan();
    expect(svc.shadow(5).open[0]).toMatchObject({ buyRttMs: null, sellRttMs: null });
  });

  it('keeps going when saving a record fails', async () => {
    const { svc, clock, state, db } = make();
    db.saveShadow.mockRejectedValue(new Error('db down'));
    await svc.scan();
    clock.t += 3000;
    state.data.mexc = state.data.mexc.map((i) => (i.symbol === 'XYZUSDT' ? inst('mexc', 'XYZUSDT', 99.9, 100.0) : i));
    await expect(svc.scan()).resolves.toBeUndefined();
    expect(svc.shadow(5).recent).toHaveLength(1); // still in memory
  });

  it('loads the last day of records from the database when it starts', async () => {
    const { svc, db, clock } = make();
    const old: ShadowRecord = {
      id: 'old1', symbol: 'A', buyExchange: 'okx', sellExchange: 'binance', openedAt: clock.t - 7200_000, lastSeenAt: clock.t - 7197_000, closedAt: clock.t - 7194_000,
      lifetimeMs: 3000, scans: 2, netBpsAtOpen: 3, peakNetBps: 4, buyAskAtOpen: 1, sellBidAtOpen: 1, sizedQty: null, sizedNotionalUsd: null, expectedProfitUsd: null, buyRttMs: 140, sellRttMs: 59,
    };
    db.loadShadow.mockResolvedValue([old]);
    await svc.onModuleInit();
    svc.onModuleDestroy();
    expect(db.loadShadow).toHaveBeenCalledWith(clock.t - 24 * 3_600_000, 500);
    expect(svc.shadow(10).recent.map((r) => r.id)).toEqual(['old1']);
  });
});

describe('ScannerService status', () => {
  it('reports the fees and limits the numbers assume and when it last scanned', async () => {
    const { svc } = make();
    expect(svc.status().lastScanAt).toBeNull();
    await svc.scan();
    expect(svc.status()).toMatchObject({
      enabled: true, lastScanAt: 1_000_000, scanIntervalMs: 3000, feeBps: FEES,
      limits: { maxGrossBps: 300, minVolumeUsd: 250_000, maxSpreadBps: 50 },
    });
  });
});

describe('ScannerService with editable settings', () => {
  it('uses the fees and thresholds from the settings when there are some, so a VIP fee tier changes the net gaps', async () => {
    const { svc } = make();
    await svc.scan();
    const standard = svc.opportunities({ limit: 5, minNetBps: -1000, includeFlagged: true }).items.find((i) => i.symbol === 'BTCUSDT')!.netBps;

    const cheap = {
      get: () => ({ mode: 'off', trader: {}, scanner: { feeBps: { binance: 0, okx: 0, kucoin: 0, mexc: 0 }, minVolumeUsd: 250_000, maxGrossBps: 300, maxSpreadBps: 50 } }),
    };
    const made = make();
    (made.svc as unknown as { settings: unknown }).settings = cheap;
    await made.svc.scan();
    const free = made.svc.opportunities({ limit: 5, minNetBps: -1000, includeFlagged: true }).items.find((i) => i.symbol === 'BTCUSDT')!.netBps;
    expect(free).toBeGreaterThan(standard + 14); // 15 bps of fees gone
    expect(made.svc.status().feeBps).toEqual({ binance: 0, okx: 0, kucoin: 0, mexc: 0 });
  });

  it('flags a thin leg by the threshold in the settings, not the one it started with', async () => {
    const made = make();
    (made.svc as unknown as { settings: unknown }).settings = {
      get: () => ({ mode: 'off', trader: {}, scanner: { feeBps: FEES, minVolumeUsd: 10_000_000, maxGrossBps: 300, maxSpreadBps: 50 } }),
    };
    await made.svc.scan();
    const xyz = made.svc.opportunities({ limit: 5, minNetBps: -1000, includeFlagged: true }).items.find((i) => i.symbol === 'XYZUSDT')!;
    expect(xyz.flags).toContain('thin'); // volume 5M is under the 10M floor
  });
});
