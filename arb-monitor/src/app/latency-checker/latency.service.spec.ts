import { Test } from '@nestjs/testing';
import { LatencyService } from './latency.service';
import { EXCHANGE_PROBE_TARGETS } from '../config';

describe('LatencyService', () => {
  let service: LatencyService;
  let maxConcurrent: number;
  let active: number;
  let fetchMock: jest.Mock;

  beforeEach(async () => {
    maxConcurrent = 0;
    active = 0;
    fetchMock = jest.fn(async () => {
      active += 1;
      maxConcurrent = Math.max(maxConcurrent, active);
      await Promise.resolve();
      active -= 1;
      return { ok: true } as Response;
    });
    global.fetch = fetchMock as unknown as typeof fetch;

    const moduleRef = await Test.createTestingModule({
      providers: [LatencyService],
    }).compile();
    service = moduleRef.get(LatencyService);
    // onModuleInit fires one immediate check; that's fine for assertions below.
    service.onModuleInit();
  });

  afterEach(() => {
    service.onModuleDestroy();
    jest.restoreAllMocks();
  });

  it('is defined and starts with an immediate probe cycle', async () => {
    expect(service).toBeDefined();
    // The init check resolves asynchronously; give it a microtask tick.
    await Promise.resolve();
    expect(fetchMock).toHaveBeenCalled();
  });

  it('probes all exchanges concurrently, not sequentially', async () => {
    await service.runCheck();
    expect(maxConcurrent).toBe(EXCHANGE_PROBE_TARGETS.length);
  });

  it('returns one latest metric per exchange in stable order', async () => {
    await service.runCheck();
    const latest = service.getLatest();
    expect(latest.map((m) => m.exchange)).toEqual(
      EXCHANGE_PROBE_TARGETS.map((t) => t.exchange),
    );
    for (const m of latest) {
      expect(m.latencyMs).toBeGreaterThanOrEqual(0);
      expect(['healthy', 'degraded']).toContain(m.status);
    }
  });

  it('computes ordered statistics (min <= p50 <= p95 <= max)', async () => {
    for (let i = 0; i < 10; i++) await service.runCheck();
    const summary = service.getSummary();
    expect(summary).toHaveLength(EXCHANGE_PROBE_TARGETS.length);
    for (const s of summary) {
      expect(s.samples).toBe(11); // 1 from init + 10 explicit
      expect(s.minLatencyMs).toBeLessThanOrEqual(s.p50LatencyMs);
      expect(s.p50LatencyMs).toBeLessThanOrEqual(s.p95LatencyMs);
      expect(s.p95LatencyMs).toBeLessThanOrEqual(s.maxLatencyMs);
      expect(s.uptimePct).toBe(100);
      expect(s.jitterMs).toBeGreaterThanOrEqual(0);
    }
  });

  it('marks a failed exchange as down with uptime penalty', async () => {
    const failing = 'https://api.kucoin.com/api/v1/timestamp';
    global.fetch = jest.fn(async (input: RequestInfo | URL) => {
      if (String(input) === failing) throw new Error('boom');
      return { ok: true } as Response;
    }) as unknown as typeof fetch;

    await service.runCheck();

    const kucoin = service.getSummary().find((s) => s.exchange === 'kucoin');
    expect(kucoin?.status).toBe('down');
    expect(kucoin?.currentLatencyMs).toBe(-1);
    expect(kucoin?.uptimePct).toBeLessThan(100);

    const metric = service.getLatest().find((m) => m.exchange === 'kucoin');
    expect(metric?.error).toBe('connection_failed');
  });

  it('caps history at the configured ring-buffer size', async () => {
    const iterations = 505; // default cap is 500
    for (let i = 0; i < iterations; i++) await service.runCheck();
    const history = service.getHistory();
    for (const target of EXCHANGE_PROBE_TARGETS) {
      expect(history[target.exchange].length).toBeLessThanOrEqual(500);
    }
    const summary = service.getSummary();
    for (const s of summary) {
      expect(s.samples).toBeLessThanOrEqual(501); // +1 from init check
    }
  });

  it('emits an update notification after every completed cycle', async () => {
    const seen: void[] = [];
    const sub = service.updates$.subscribe(() => seen.push(undefined));
    await service.runCheck();
    expect(seen.length).toBe(1);
    sub.unsubscribe();
  });
});
