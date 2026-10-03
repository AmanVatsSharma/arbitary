import { Test } from '@nestjs/testing';
import { BinanceService } from '../binance/binance.service';
import { MarketStreamService } from './market-stream.service';

/** Minimal WebSocket double — records handlers, lets tests fire events. */
class FakeWebSocket {
  static instances: FakeWebSocket[] = [];
  static get last(): FakeWebSocket {
    return FakeWebSocket.instances[FakeWebSocket.instances.length - 1];
  }
  readonly url: string;
  closed = false;
  closeCode = 0;
  private handlers = new Map<string, Set<(ev: unknown) => void>>();

  constructor(url: string) {
    this.url = url;
    FakeWebSocket.instances.push(this);
  }

  addEventListener(event: string, handler: (ev: unknown) => void): void {
    if (!this.handlers.has(event)) this.handlers.set(event, new Set());
    this.handlers.get(event)!.add(handler);
  }

  close(code = 1000): void {
    if (this.closed) return;
    this.closed = true;
    this.closeCode = code;
    this.emit('close', {});
  }

  /** Test helpers: simulate server-sent socket events. */
  emit(event: string, payload: unknown): void {
    for (const h of this.handlers.get(event) ?? []) h(payload);
  }

  message(stream: string, data: unknown): void {
    this.emit('message', { data: JSON.stringify({ stream, data }) });
  }
}

describe('MarketStreamService', () => {
  let binance: { getTicker: jest.Mock; getOrderBook: jest.Mock };

  /** Installs fake timers first when asked, then boots the service. */
  const createService = async (fakeTimers = false) => {
    if (fakeTimers) jest.useFakeTimers();
    FakeWebSocket.instances = [];
    global.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    const moduleRef = await Test.createTestingModule({
      providers: [
        MarketStreamService,
        { provide: BinanceService, useValue: binance },
      ],
    }).compile();
    const svc = moduleRef.get(MarketStreamService);
    svc.onModuleInit();
    return svc;
  };

  beforeEach(() => {
    binance = {
      getTicker: jest.fn().mockResolvedValue({
        symbol: 'BTCUSDT',
        lastPrice: 100,
        priceChangePercent: 1,
        highPrice: 110,
        lowPrice: 90,
        volume: 10,
        quoteVolume: 1000,
        bidPrice: 99.9,
        askPrice: 100.1,
      }),
      getOrderBook: jest.fn().mockResolvedValue({
        symbol: 'BTCUSDT',
        lastUpdateId: 1,
        bids: [{ price: 99.9, quantity: 1 }],
        asks: [{ price: 100.1, quantity: 1 }],
      }),
    };
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  const openSocket = () => FakeWebSocket.last.emit('open', {});

  it('connects to the combined stream on init', async () => {
    const service = await createService();
    try {
      expect(FakeWebSocket.instances).toHaveLength(1);
      expect(FakeWebSocket.last.url).toContain('btcusdt@ticker');
      expect(FakeWebSocket.last.url).toContain('@depth20@100ms');
      expect(FakeWebSocket.last.url).toContain('btcusdt@trade');
      expect(service.getFeedInfo().status).toBe('connecting');
    } finally {
      service.onModuleDestroy();
    }
  });

  it('reports live once the socket opens and maps ticker updates', async () => {
    const service = await createService();
    try {
      openSocket();
      expect(service.getFeedInfo().status).toBe('live');

      const tickers: unknown[] = [];
      service.ticker$.subscribe((t) => tickers.push(t));

      FakeWebSocket.last.message('btcusdt@ticker', {
        E: 123,
        s: 'BTCUSDT',
        c: '65000.5',
        P: '2.35',
        h: '66000',
        l: '64000',
        v: '1234.5',
        q: '80000000',
        b: '64999.9',
        a: '65000.1',
      });

      expect(service.getTickerSnapshot()).toMatchObject({
        symbol: 'BTCUSDT',
        lastPrice: 65000.5,
        priceChangePercent: 2.35,
        bidPrice: 64999.9,
        askPrice: 65000.1,
      });
      expect(tickers).toHaveLength(1);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('maps partial-depth updates with numeric levels', async () => {
    const service = await createService();
    try {
      openSocket();
      FakeWebSocket.last.message('btcusdt@depth20@100ms', {
        lastUpdateId: 42,
        bids: [
          ['64999.5', '1.5'],
          ['64999.0', '2'],
        ],
        asks: [['65000.5', '0.75']],
      });
      const book = service.getOrderBookSnapshot();
      expect(book?.lastUpdateId).toBe(42);
      expect(book?.bids).toEqual([
        { price: 64999.5, quantity: 1.5 },
        { price: 64999, quantity: 2 },
      ]);
      expect(book?.asks).toEqual([{ price: 65000.5, quantity: 0.75 }]);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('keeps a newest-first trade tape capped at the configured size', async () => {
    const service = await createService();
    try {
      openSocket();
      for (let i = 0; i < 50; i++) {
        FakeWebSocket.last.message('btcusdt@trade', {
          t: i,
          p: '65000',
          q: '0.5',
          T: 1700000000000 + i,
          m: i % 2 === 0,
        });
      }
      const tape = service.getTradeTape();
      expect(tape.length).toBe(40); // tradeTapeSize default
      expect(tape[0].id).toBe(49); // newest first
      expect(tape[0].quoteQty).toBeCloseTo(32500);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('schedules a jittered reconnect on close and reports reconnecting', async () => {
    const service = await createService(true);
    try {
      openSocket();
      FakeWebSocket.last.close();
      expect(service.getFeedInfo().status).toBe('reconnecting');
      expect(service.getFeedInfo().reconnectAttempts).toBe(1);

      jest.advanceTimersByTime(35_000); // > max backoff cap
      expect(FakeWebSocket.instances.length).toBe(2);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('activates the REST fallback after repeated failures and restores on reconnect', async () => {
    const service = await createService(true);
    try {
      for (let i = 0; i < 3; i++) {
        FakeWebSocket.last.emit('error', {});
        FakeWebSocket.last.close();
        jest.advanceTimersByTime(35_000);
      }
      expect(service.getFeedInfo().usingRestFallback).toBe(true);

      // Let the fallback's initial poll flush.
      await Promise.resolve();
      await Promise.resolve();
      expect(binance.getTicker).toHaveBeenCalled();
      expect(service.getTickerSnapshot()).toMatchObject({ lastPrice: 100 });

      // Socket recovers -> fallback stops.
      FakeWebSocket.last.emit('open', {});
      expect(service.getFeedInfo().usingRestFallback).toBe(false);
      expect(service.getFeedInfo().status).toBe('live');
    } finally {
      service.onModuleDestroy();
    }
  });

  it('force-cycles a silent connection via the staleness watchdog', async () => {
    const service = await createService(true);
    try {
      openSocket();
      jest.advanceTimersByTime(12_000); // > feedStaleAfterMs default
      expect(FakeWebSocket.last.closed).toBe(true); // old socket was cycled
      expect(['stale', 'reconnecting']).toContain(service.getFeedInfo().status);
    } finally {
      service.onModuleDestroy();
    }
  });

  it('completes all subjects on destroy', async () => {
    const service = await createService();
    let tickerDone = false;
    service.ticker$.subscribe({ complete: () => (tickerDone = true) });
    service.onModuleDestroy();
    expect(tickerDone).toBe(true);
  });
});
