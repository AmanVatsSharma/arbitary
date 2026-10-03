import { PriceService } from './price.service';

const rows = [
  { symbol: 'BTCUSDT', price: '60000.50' },
  { symbol: 'ETHUSDT', price: '3000' },
  { symbol: 'BADUSDT', price: '0' },
  { symbol: 'NANUSDT', price: 'abc' },
  { symbol: 'BTCEUR', price: '55000' },
];
const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });

describe('PriceService', () => {
  it('values USDT at 1 and other assets from their USDT market', async () => {
    const snap = await new PriceService(async () => ok(rows)).snapshot();
    expect(snap.usdPrice('USDT')).toBe(1);
    expect(snap.usdPrice('BTC')).toBe(60000.5);
    expect(snap.usdPrice('ETH')).toBe(3000);
  });

  it('returns null — never a guess — for unknown assets and invalid prices', async () => {
    const snap = await new PriceService(async () => ok(rows)).snapshot();
    expect(snap.usdPrice('XYZ')).toBeNull();
    expect(snap.usdPrice('BAD')).toBeNull();
    expect(snap.usdPrice('NAN')).toBeNull();
  });

  it('caches within the TTL and refetches after it', async () => {
    let t = 1000;
    const fetchFn = jest.fn(async (_url: string) => ok(rows));
    const svc = new PriceService(fetchFn, 5000, () => t);
    await svc.snapshot();
    t = 3000;
    await svc.snapshot();
    expect(fetchFn).toHaveBeenCalledTimes(1);
    t = 7000;
    await svc.snapshot();
    expect(fetchFn).toHaveBeenCalledTimes(2);
  });

  it('throws on a non-OK response and requests the mainnet ticker endpoint', async () => {
    const fetchFn = jest.fn(async (_url: string) => ({ ok: false, status: 503, json: async () => [] }));
    await expect(new PriceService(fetchFn).snapshot()).rejects.toThrow(/HTTP 503/);
    expect(fetchFn).toHaveBeenCalledWith('https://api.binance.com/api/v3/ticker/price');
  });
});
