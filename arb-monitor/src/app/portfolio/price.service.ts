import { BINANCE_BASE_URL } from '../execution/binance-constants';

export interface PriceSnapshot {
  /** USD value of one unit, or null when no USDT market exists. Never a guess. */
  usdPrice(asset: string): number | null;
}

type FetchFn = (url: string) => Promise<{ ok: boolean; status: number; json(): Promise<unknown> }>;

/** Binance public ticker prices (all symbols), cached briefly. */
export class PriceService {
  private cache: { at: number; map: Map<string, number> } | null = null;

  constructor(
    private readonly fetchFn: FetchFn = (url) => fetch(url),
    private readonly ttlMs = 5000,
    private readonly now: () => number = Date.now,
  ) {}

  async snapshot(): Promise<PriceSnapshot> {
    const map = await this.load();
    return {
      usdPrice: (asset) => (asset === 'USDT' ? 1 : (map.get(`${asset}USDT`) ?? null)),
    };
  }

  private async load(): Promise<Map<string, number>> {
    if (this.cache && this.now() - this.cache.at < this.ttlMs) return this.cache.map;
    const res = await this.fetchFn(`${BINANCE_BASE_URL}/api/v3/ticker/price`);
    if (!res.ok) throw new Error(`Binance price feed HTTP ${res.status}`);
    const rows = (await res.json()) as Array<{ symbol: string; price: string }>;
    const map = new Map<string, number>();
    for (const r of rows) {
      const price = Number(r.price);
      if (Number.isFinite(price) && price > 0) map.set(r.symbol, price);
    }
    this.cache = { at: this.now(), map };
    return map;
  }
}
