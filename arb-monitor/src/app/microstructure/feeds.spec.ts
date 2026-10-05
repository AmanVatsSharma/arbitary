import { createFeedSpecs } from './feeds';

const inst = { base: 'ETH', quote: 'USDT' };

describe('createFeedSpecs', () => {
  it('builds each venue\'s public stream for the chosen instrument', async () => {
    const f = createFeedSpecs(inst);
    expect((await f.binance.prepare()).url).toBe('wss://stream.binance.com:9443/ws/ethusdt@bookTicker');
    const okx = await f.okx.prepare();
    expect(JSON.parse(okx.subscribe[0])).toEqual({ op: 'subscribe', args: [{ channel: 'bbo-tbt', instId: 'ETH-USDT' }] });
    expect(okx.ping).toBe('ping');
    const mexc = await f.mexc.prepare();
    expect(JSON.parse(mexc.subscribe[0]).params).toEqual(['spot@public.aggre.bookTicker.v3.api.pb@100ms@ETHUSDT']);
    expect(f.mexc.binary).toBe(true);
    expect(f.mexc.cadenceFloorMs).toBe(100);
  });

  it('asks KuCoin for a token, then connects to the server it names', async () => {
    const calls: Array<{ url: string; init?: any }> = [];
    const f = createFeedSpecs(inst, async (url, init) => {
      calls.push({ url, init });
      return {
        ok: true,
        status: 200,
        json: async () => ({ data: { token: 'tok/en+1', instanceServers: [{ endpoint: 'wss://ws-api-spot.kucoin.com/', pingInterval: 18000 }] } }),
      };
    });
    const p = await f.kucoin.prepare();
    expect(calls[0].url).toBe('https://api.kucoin.com/api/v1/bullet-public');
    expect(calls[0].init.method).toBe('POST');
    expect(p.url.startsWith('wss://ws-api-spot.kucoin.com/?token=tok%2Fen%2B1&connectId=')).toBe(true);
    expect(JSON.parse(p.subscribe[0]).topic).toBe('/market/ticker:ETH-USDT');
    expect(p.pingEveryMs).toBeLessThan(18_000);
    expect(JSON.parse(p.ping!).type).toBe('ping');
  });

  it('fails the KuCoin preparation (so the connection retries) on a bad token response', async () => {
    const bad = createFeedSpecs(inst, async () => ({ ok: false, status: 503, json: async () => ({}) }));
    await expect(bad.kucoin.prepare()).rejects.toThrow(/503/);
    const empty = createFeedSpecs(inst, async () => ({ ok: true, status: 200, json: async () => ({ data: {} }) }));
    await expect(empty.kucoin.prepare()).rejects.toThrow(/unexpected/);
  });

  it('wires each venue to its own parser and refuses the wrong kind of frame', () => {
    const f = createFeedSpecs({ base: 'BTC', quote: 'USDT' });
    expect(f.binance.parse('{"b":"1","a":"2"}')).toEqual({ bid: 1, ask: 2 });
    expect(f.binance.parse(new Uint8Array(3))).toBeNull();
    expect(f.mexc.parse('{"id":0,"code":0}')).toBeNull(); // text acknowledgement
    expect(f.okx.parse('pong')).toBeNull();
  });

  it("marks KuCoin's timestamp as a trade time, so it is never reported as feed latency", () => {
    const f = createFeedSpecs(inst);
    expect(f.kucoin.exchangeTsMeans).toBe('trade');
    expect(f.okx.exchangeTsMeans ?? 'quote').toBe('quote');
    expect(f.mexc.exchangeTsMeans ?? 'quote').toBe('quote');
  });
});
