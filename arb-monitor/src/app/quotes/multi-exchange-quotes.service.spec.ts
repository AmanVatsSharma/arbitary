import { Test } from '@nestjs/testing';
import { Subject } from 'rxjs';
import { MarketStreamService } from '../market/market-stream.service';
import { ArbitrageService } from './arbitrage.service';
import { MultiExchangeQuotesService } from './multi-exchange-quotes.service';

describe('MultiExchangeQuotesService', () => {
  let service: MultiExchangeQuotesService;
  let ticker$: Subject<{
    bidPrice: number;
    askPrice: number;
    lastPrice: number;
    eventTime?: number;
    receivedAt?: number;
  }>;

  beforeEach(async () => {
    ticker$ = new Subject();
    const moduleRef = await Test.createTestingModule({
      providers: [
        MultiExchangeQuotesService,
        ArbitrageService,
        {
          provide: MarketStreamService,
          useValue: {
            ticker$,
            getTickerSnapshot: () => null,
          },
        },
      ],
    }).compile();
    service = moduleRef.get(MultiExchangeQuotesService);
    global.fetch = jest.fn(async () => {
      throw new Error('offline');
    }) as unknown as typeof fetch;
    service.onModuleInit();
  });

  afterEach(() => {
    service.onModuleDestroy();
  });

  it('feeds binance quotes from the WebSocket ticker stream', () => {
    const seen: string[] = [];
    service.quotes$.subscribe((p) => seen.push(p.baseSymbol));

    const receivedAt = Date.now();
    ticker$.next({
      bidPrice: 100.1,
      askPrice: 100.2,
      lastPrice: 100.15,
      eventTime: receivedAt - 120, // exchange event 120ms before local receive
      receivedAt,
    });

    const snap = service.getSnapshot();
    const binance = snap.quotes.find((q) => q.exchange === 'binance');
    expect(binance).toMatchObject({
      bid: 100.1,
      ask: 100.2,
      source: 'ws',
      rttMs: 120, // push delay
    });
    expect(snap.baseSymbol).toBe('BTC/USDT');
    expect(seen.length).toBeGreaterThanOrEqual(1);
  });

  it('ignores zero-sided binance ticks', () => {
    ticker$.next({ bidPrice: 0, askPrice: 0, lastPrice: 0 });
    expect(
      service.getSnapshot().quotes.find((q) => q.exchange === 'binance'),
    ).toBeUndefined();
  });

  it('parses OKX / KuCoin / MEXC payloads and keeps prior quotes on failure', async () => {
    const okxPayload = { data: [{ bidPx: '101.5', askPx: '101.6', last: '101.55' }] };
    const kucoinPayload = { data: { bestBid: '100.9', bestAsk: '101.0', price: '100.95' } };
    const mexcPayload = { bidPrice: '100.4', askPrice: '100.5' };

    (global.fetch as jest.Mock).mockImplementation(async (url: string | URL) => {
      const u = String(url);
      if (u.includes('okx')) return { ok: true, json: async () => okxPayload } as Response;
      if (u.includes('kucoin')) return { ok: true, json: async () => kucoinPayload } as Response;
      if (u.includes('mexc')) return { ok: true, json: async () => mexcPayload } as Response;
      throw new Error('no route');
    });

    // Trigger a poll cycle through the private timer path.
    await (service as unknown as { poll: () => Promise<void> }).poll();

    const snap = service.getSnapshot();
    const byName = new Map(snap.quotes.map((q) => [q.exchange, q]));
    expect(byName.get('okx')).toMatchObject({ bid: 101.5, ask: 101.6, source: 'rest' });
    expect(byName.get('kucoin')).toMatchObject({ bid: 100.9, ask: 101.0, source: 'rest' });
    expect(byName.get('mexc')).toMatchObject({ bid: 100.4, ask: 100.5, last: null });

    // Best route: buy MEXC @ 100.5, sell OKX @ 101.5.
    const best = snap.opportunities[0];
    expect(best.buyExchange).toBe('mexc');
    expect(best.sellExchange).toBe('okx');
    expect(best.grossPct).toBeCloseTo((101.5 - 100.5) / 100.5 * 100, 6);

    // All REST endpoints fail now -> previous quotes must survive.
    (global.fetch as jest.Mock).mockImplementation(async () => {
      throw new Error('offline');
    });
    await (service as unknown as { poll: () => Promise<void> }).poll();
    const after = service.getSnapshot();
    expect(after.quotes.find((q) => q.exchange === 'okx')?.bid).toBe(101.5);
  });
});
