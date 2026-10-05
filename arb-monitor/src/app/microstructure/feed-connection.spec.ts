import { FeedConnection, FeedSpec, WebSocketLike } from './feed-connection';
import type { Tick } from './tick';

class FakeSocket implements WebSocketLike {
  static instances: FakeSocket[] = [];
  readyState = 0;
  binaryType = 'blob';
  sent: string[] = [];
  closed = false;
  private listeners: Record<string, Array<(ev: any) => void>> = {};
  constructor(public url: string) {
    FakeSocket.instances.push(this);
  }
  addEventListener(type: string, fn: (ev: any) => void) {
    (this.listeners[type] ??= []).push(fn);
  }
  send(data: string) {
    this.sent.push(data);
  }
  close() {
    if (this.closed) return;
    this.closed = true;
    this.readyState = 3;
    this.emit('close', {});
  }
  emit(type: string, ev: any) {
    (this.listeners[type] ?? []).forEach((f) => f(ev));
  }
  open() {
    this.readyState = 1;
    this.emit('open', {});
  }
  message(data: unknown) {
    this.emit('message', { data });
  }
}

const flush = () => jest.advanceTimersByTimeAsync(0);

function setup(over: Partial<FeedSpec> = {}) {
  FakeSocket.instances = [];
  let clock = 1_000_000;
  const ticks: Tick[] = [];
  const spec: FeedSpec = {
    venue: 'okx',
    channel: 'test feed',
    prepare: async () => ({ url: 'wss://example/feed', subscribe: ['{"sub":1}'] }),
    parse: (d) => (typeof d === 'string' && d.startsWith('Q') ? { bid: Number(d.slice(1)), ask: Number(d.slice(1)) + 1, exchangeTs: 5 } : null),
    ...over,
  };
  const conn = new FeedConnection({
    spec,
    onTick: (t) => ticks.push(t),
    createSocket: (url) => new FakeSocket(url),
    now: () => clock,
    random: () => 1, // full backoff, no jitter reduction
    staleAfterMs: 10_000,
  });
  return { conn, ticks, setClock: (c: number) => (clock = c), tick: (ms: number) => (clock += ms) };
}

const sock = () => FakeSocket.instances[FakeSocket.instances.length - 1];

describe('FeedConnection', () => {
  beforeEach(() => jest.useFakeTimers());
  afterEach(() => jest.useRealTimers());

  it('connects, subscribes, and turns quote frames into ticks stamped with the receive time', async () => {
    const { conn, ticks } = setup();
    conn.start();
    expect(conn.state).toBe('connecting');
    await flush();
    sock().open();
    expect(conn.state).toBe('live');
    expect(sock().sent).toEqual(['{"sub":1}']);
    sock().message('Q100');
    expect(ticks).toEqual([{ venue: 'okx', t: 1_000_000, bid: 100, ask: 101, exchangeTs: 5 }]);
    conn.stop();
  });

  it('ignores frames that are not quotes (acknowledgements, keepalive replies)', async () => {
    const { conn, ticks } = setup();
    conn.start();
    await flush();
    sock().open();
    sock().message('pong');
    sock().message('{"event":"subscribe"}');
    expect(ticks).toHaveLength(0);
    expect(conn.messagesPerSec()).toBeGreaterThan(0); // still counted as traffic
    conn.stop();
  });

  it('reconnects with backoff after the socket closes, and counts the reconnect', async () => {
    const { conn } = setup();
    conn.start();
    await flush();
    sock().open();
    sock().close();
    expect(conn.state).toBe('reconnecting');
    expect(FakeSocket.instances).toHaveLength(1);
    await jest.advanceTimersByTimeAsync(2_100); // first backoff is 2s with no jitter reduction
    expect(FakeSocket.instances).toHaveLength(2);
    sock().open();
    expect(conn.state).toBe('live');
    expect(conn.reconnects).toBe(1);
    conn.stop();
  });

  it('backs off longer after repeated failures, up to a cap', async () => {
    const { conn } = setup();
    conn.start();
    await flush();
    for (let i = 0; i < 8; i++) {
      sock().close();
      await jest.advanceTimersByTimeAsync(31_000);
    }
    expect(FakeSocket.instances.length).toBeGreaterThanOrEqual(8);
    const before = FakeSocket.instances.length;
    sock().close();
    await jest.advanceTimersByTimeAsync(29_000);
    expect(FakeSocket.instances).toHaveLength(before); // cap is 30 s: not yet
    await jest.advanceTimersByTimeAsync(2_000);
    expect(FakeSocket.instances).toHaveLength(before + 1);
    conn.stop();
  });

  it('cycles a connection that goes silent', async () => {
    const { conn, tick } = setup();
    conn.start();
    await flush();
    sock().open();
    sock().message('Q1');
    tick(11_000);
    await jest.advanceTimersByTimeAsync(1_000);
    expect(sock().closed).toBe(true);
    expect(['stale', 'reconnecting']).toContain(conn.state);
    conn.stop();
  });

  it('sends the keepalive on schedule and stops sending once closed', async () => {
    const { conn } = setup({
      prepare: async () => ({ url: 'wss://example/feed', subscribe: [], ping: 'ping', pingEveryMs: 20_000 }),
    });
    conn.start();
    await flush();
    sock().open();
    await jest.advanceTimersByTimeAsync(45_000);
    expect(sock().sent.filter((m) => m === 'ping')).toHaveLength(2);
    const s = sock();
    s.close();
    await jest.advanceTimersByTimeAsync(10_000);
    expect(s.sent.filter((m) => m === 'ping')).toHaveLength(2);
    conn.stop();
  });

  it('retries when preparing the connection fails (for example a token request)', async () => {
    let calls = 0;
    const { conn } = setup({
      prepare: async () => {
        calls++;
        if (calls === 1) throw new Error('token endpoint down');
        return { url: 'wss://example/feed', subscribe: [] };
      },
    });
    conn.start();
    await flush();
    expect(FakeSocket.instances).toHaveLength(0);
    expect(conn.state).toBe('reconnecting');
    await jest.advanceTimersByTimeAsync(2_100);
    expect(FakeSocket.instances).toHaveLength(1);
    conn.stop();
  });

  it('stop() closes the socket and never reconnects', async () => {
    const { conn } = setup();
    conn.start();
    await flush();
    sock().open();
    conn.stop();
    expect(sock().closed).toBe(true);
    await jest.advanceTimersByTimeAsync(120_000);
    expect(FakeSocket.instances).toHaveLength(1);
    expect(conn.state).toBe('down');
  });

  it('hands binary frames to the parser as bytes', async () => {
    const seen: unknown[] = [];
    const { conn } = setup({
      binary: true,
      parse: (d) => {
        seen.push(d);
        return null;
      },
    });
    conn.start();
    await flush();
    expect(sock().binaryType).toBe('arraybuffer');
    sock().open();
    sock().message(Uint8Array.from([1, 2, 3]).buffer);
    expect(seen[0]).toBeInstanceOf(Uint8Array);
    expect(Array.from(seen[0] as Uint8Array)).toEqual([1, 2, 3]);
    conn.stop();
  });

  it('measures the recent message rate', async () => {
    const { conn, tick } = setup();
    conn.start();
    await flush();
    sock().open();
    for (let i = 0; i < 50; i++) {
      sock().message('Q1');
      tick(100); // 10 msgs/s for 5 s
    }
    const rate = conn.messagesPerSec();
    expect(rate).toBeGreaterThan(8);
    expect(rate).toBeLessThan(12);
    conn.stop();
  });
});
