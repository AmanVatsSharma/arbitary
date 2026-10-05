import { BadRequestException } from '@nestjs/common';
import { MicrostructureController } from './microstructure.controller';
import { MicrostructureService } from './microstructure.service';

function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const END = 2_000_000_000_000;
const WINDOW_MS = 300_000;

/** A jumpy mid path as [offsetMs, mid] pairs. */
function path(seed: number) {
  const r = rng(seed);
  const out: Array<[number, number]> = [[0, 86_000]];
  let t = 0;
  let mid = 86_000;
  while (t < WINDOW_MS) {
    t += -Math.log(1 - r()) * 150;
    const u = r() - 0.5;
    mid *= Math.exp((-1 * Math.sign(u) * Math.log(1 - 2 * Math.abs(u))) / 1e4 * 1.2);
    out.push([t, mid]);
  }
  return out;
}

function feed(svc: MicrostructureService, venue: 'binance' | 'okx' | 'kucoin' | 'mexc', p: Array<[number, number]>, delayMs: number, stampOffset?: number) {
  for (const [off, mid] of p) {
    const t = END - WINDOW_MS + off + delayMs;
    if (t > END) break;
    svc.ingest({ venue, t, bid: mid - 0.005, ask: mid + 0.005, ...(stampOffset !== undefined ? { exchangeTs: t - stampOffset } : {}) });
  }
}

function build() {
  const svc = new MicrostructureService();
  svc.clock = () => END;
  const p = path(11);
  feed(svc, 'binance', p, 0);
  feed(svc, 'okx', p, 300, 40);
  return svc;
}

describe('MicrostructureService', () => {
  it('names the venue that moves first and measures the lag, from ticks alone', () => {
    const o = build().overview(300, 100);
    expect(o.verdict.kind).toBe('leader');
    expect(o.verdict.leader).toBe('binance');
    const pair = o.pairs.find((x) => x.a === 'binance' && x.b === 'okx')!;
    expect(pair.lagMs!).toBeGreaterThan(260);
    expect(pair.lagMs!).toBeLessThan(340);
    expect(o.symbol).toBe('BTCUSDT');
  });

  it('reports the health of every venue, including ones that have sent nothing', () => {
    const o = build().overview(300, 100);
    expect(o.feeds.map((f) => f.venue)).toEqual(['binance', 'okx', 'kucoin', 'mexc']);
    const binance = o.feeds[0];
    expect(binance.ticksPerSec).toBeGreaterThan(3);
    expect(binance.medianGapMs).not.toBeNull();
    expect(binance.spreadBps!).toBeGreaterThan(0);
    const mexc = o.feeds[3];
    expect(mexc.state).toBe('down');
    expect(mexc.ticksPerSec).toBe(0);
    expect(mexc.channel).toMatch(/100 ms/);
    expect(mexc.resolutionMs).toBe(100); // an aggregated feed can never be finer than its batch
  });

  it('derives the exchange-stamp lag only for feeds that carry a timestamp', () => {
    const o = build().overview(300, 100);
    expect(o.feeds[0].exchangeStampLagMs).toBeNull(); // Binance bookTicker has none
    expect(o.feeds[1].exchangeStampLagMs).toBe(40);
  });

  it('ignores a trade-time stamp (KuCoin) instead of reporting it as feed latency', () => {
    const svc = build();
    feed(svc, 'kucoin', path(11), 0, 700);
    const kucoin = svc.overview(300, 100).feeds[2];
    expect(kucoin.ticksPerSec).toBeGreaterThan(0);
    expect(kucoin.exchangeStampLagMs).toBeNull();
  });

  it('explains its limits in plain language', () => {
    const notes = build().overview(300, 100).notes.join(' ');
    expect(notes).toMatch(/measured at this server/i);
    expect(notes).toMatch(/No data yet from KuCoin, MEXC/);
  });

  it('warns when less history exists than the window requested', () => {
    const notes = build().overview(900, 100).notes.join(' ');
    expect(notes).toMatch(/Only \d+ s of history/);
  });

  it('serves repeated requests from a short cache', () => {
    const svc = build();
    expect(svc.overview(300, 100)).toBe(svc.overview(300, 100));
    expect(svc.overview(300, 100)).not.toBe(svc.overview(300, 50));
  });

  it('protects the server: past a small compute budget it serves the last result, or says it is busy', () => {
    const svc = build();
    const base = { leader: 'binance' as const, follower: 'okx' as const, thresholdBps: 1.5, triggerWindowMs: 500, latencyMs: 50, holdMs: 1000, feeBpsPerSide: 10, windowSec: 300 };
    let now = END;
    svc.clock = () => now;
    const first = svc.follow(base);
    // Burn the rest of this second's budget on different parameters.
    for (let i = 0; i < 7; i++) svc.follow({ ...base, thresholdBps: 2 + i });
    // A new set of parameters now has nothing cached and no budget left.
    expect(() => svc.follow({ ...base, thresholdBps: 20 })).toThrow(/busy/i);
    // The same parameters after their cache expired: the previous result is served instead of recomputing.
    now = END + 1_500;
    const budgetGone = (() => {
      for (let i = 0; i < 8; i++) svc.follow({ ...base, thresholdBps: 30 + i });
      return true;
    })();
    expect(budgetGone).toBe(true);
    expect(svc.follow(base)).toBe(first);
    // A second later the budget has refilled and fresh computation works again.
    now = END + 3_000;
    expect(svc.follow({ ...base, thresholdBps: 40 }).params.thresholdBps).toBe(40);
  });

  it('builds chart series for the venues that have data', () => {
    const s = build().series(60, 300);
    expect(Object.keys(s.venues)).toEqual(['binance', 'okx']);
    expect(s.t.length).toBe(s.venues.binance!.rebasedBps.length);
    expect(s.venues.okx!.deviationBps.some((v) => v !== null)).toBe(true);
  });

  it('runs a follow study, newest event first, and says whether it is executable here', () => {
    const svc = build();
    const base = { leader: 'binance' as const, follower: 'okx' as const, thresholdBps: 1.5, triggerWindowMs: 500, latencyMs: 50, holdMs: 1000, feeBpsPerSide: 10, windowSec: 300 };
    const study = svc.follow(base);
    expect(study.executableHere).toBe(false);
    expect(study.stats.detected).toBeGreaterThan(5);
    expect(study.events.length).toBeLessThanOrEqual(60);
    for (let i = 1; i < study.events.length; i++) expect(study.events[i - 1].t).toBeGreaterThan(study.events[i].t);
    expect(study.notes.join(' ')).toMatch(/only place orders on Binance/i);
    const reverse = svc.follow({ ...base, leader: 'okx', follower: 'binance' });
    expect(reverse.executableHere).toBe(true);
  });
});

describe('MicrostructureController', () => {
  const ctrl = () => new MicrostructureController(build());

  it('returns the overview for valid input', () => {
    expect(ctrl().overview({ windowSec: '300', binMs: '100' }).verdict.leader).toBe('binance');
  });

  it('answers bad input with a 400 that names the problem, instead of computing anything', () => {
    const c = ctrl();
    expect(() => c.overview({ windowSec: 'abc' })).toThrow(BadRequestException);
    try {
      c.follow({ leader: 'ftx' });
      fail('should have thrown');
    } catch (e) {
      expect((e as BadRequestException).getResponse()).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('leader') });
    }
    expect(() => c.series({ points: '99999' })).toThrow(BadRequestException);
  });

  it('defaults the follower fee to that venue\'s configured taker fee', () => {
    const study = ctrl().follow({ leader: 'binance', follower: 'okx', windowSec: '300' });
    expect(study.params.feeBpsPerSide).toBe(10);
  });
});

describe('MicrostructureService.referenceQuote', () => {
  const fresh = (state = 'live', lastMessageAgeMs = 2_000) => {
    const svc = new MicrostructureService();
    svc.clock = () => END;
    // A quiet market stores no new tick, so the quote is old while the feed is alive.
    svc.ingest({ venue: 'okx', t: END - 600_000, bid: 86_000, ask: 86_001 });
    (svc as any).feeds.set('okx', { state, lastMessageAt: END - lastMessageAgeMs });
    return svc;
  };

  it('returns the latest best bid and ask while the feed is live and recently heard from', () => {
    expect(fresh().referenceQuote('okx', 10_000)).toEqual({ bid: 86_000, ask: 86_001 });
  });

  it('refuses when the feed has been silent for longer than the limit', () => {
    expect(fresh('live', 20_000).referenceQuote('okx', 10_000)).toBeNull();
  });

  it('refuses when the feed is not live', () => {
    expect(fresh('stale').referenceQuote('okx', 10_000)).toBeNull();
    expect(fresh('reconnecting').referenceQuote('okx', 10_000)).toBeNull();
  });

  it('refuses for a venue with no feed or no quote yet', () => {
    const svc = new MicrostructureService();
    svc.clock = () => END;
    expect(svc.referenceQuote('mexc', 10_000)).toBeNull();
    (svc as any).feeds.set('mexc', { state: 'live', lastMessageAt: END - 1_000 });
    expect(svc.referenceQuote('mexc', 10_000)).toBeNull();
  });
});
