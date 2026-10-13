import type { ExchangeType } from '@arb-monitor/shared-types';
import { getPublicJson } from '../common/public-json';
import {
  parseBinanceCatalog,
  parseBinancePrices,
  parseBinanceVolumes,
  parseBitgetCatalog,
  parseBitgetPrices,
  parseKucoinCatalog,
  parseKucoinPrices,
  parseMexcCatalog,
  parseMexcPrices,
  parseMexcVolumes,
  parseOkxCatalog,
  parseOkxPrices,
} from './parsers';
import type { InstrumentSource } from './types';

export interface SourceTimeouts {
  /** The catalog responses are the largest (Binance's is about 2.5 MB), so they get longer. */
  catalogMs: number;
  callMs: number;
}

export const DEFAULT_TIMEOUTS: SourceTimeouts = { catalogMs: 45_000, callMs: 15_000 };

const LABEL: Record<ExchangeType, string> = { binance: 'Binance', okx: 'OKX', kucoin: 'KuCoin', mexc: 'MEXC', bitget: 'Bitget' };

/** The five exchanges' public market-data endpoints (no keys). Measured sizes are in the design spec. */
export function createSources(fetchFn: typeof fetch = fetch, timeouts: SourceTimeouts = DEFAULT_TIMEOUTS): InstrumentSource[] {
  const get = (exchange: ExchangeType, url: string, ms: number) => getPublicJson(fetchFn, LABEL[exchange], url, ms);
  const BN = 'https://api.binance.com';
  const MX = 'https://api.mexc.com';
  const KC = 'https://api.kucoin.com';
  const OKX = 'https://www.okx.com';
  const BG = 'https://api.bitget.com';

  return [
    {
      exchange: 'binance',
      fetchCatalog: async () =>
        parseBinanceCatalog(
          await get('binance', `${BN}/api/v3/exchangeInfo?symbolStatus=TRADING&permissions=SPOT&showPermissionSets=false`, timeouts.catalogMs),
        ),
      fetchPrices: async () => parseBinancePrices(await get('binance', `${BN}/api/v3/ticker/bookTicker`, timeouts.callMs)),
      fetchVolumes: async () => parseBinanceVolumes(await get('binance', `${BN}/api/v3/ticker/24hr`, timeouts.callMs)),
    },
    {
      exchange: 'okx',
      fetchCatalog: async () => parseOkxCatalog(await get('okx', `${OKX}/api/v5/public/instruments?instType=SPOT`, timeouts.catalogMs)),
      fetchPrices: async () => parseOkxPrices(await get('okx', `${OKX}/api/v5/market/tickers?instType=SPOT`, timeouts.callMs)),
    },
    {
      exchange: 'kucoin',
      fetchCatalog: async () => parseKucoinCatalog(await get('kucoin', `${KC}/api/v2/symbols`, timeouts.catalogMs)),
      fetchPrices: async () => parseKucoinPrices(await get('kucoin', `${KC}/api/v1/market/allTickers`, timeouts.callMs)),
    },
    {
      exchange: 'mexc',
      fetchCatalog: async () => parseMexcCatalog(await get('mexc', `${MX}/api/v3/exchangeInfo`, timeouts.catalogMs)),
      fetchPrices: async () => parseMexcPrices(await get('mexc', `${MX}/api/v3/ticker/bookTicker`, timeouts.callMs)),
      fetchVolumes: async () => parseMexcVolumes(await get('mexc', `${MX}/api/v3/ticker/24hr`, timeouts.callMs)),
    },
    {
      // One tickers call carries the best bid, best ask and 24h USDT volume for all of Bitget's ~3,500 symbols.
      exchange: 'bitget',
      fetchCatalog: async () => parseBitgetCatalog(await get('bitget', `${BG}/api/v2/spot/public/symbols`, timeouts.catalogMs)),
      fetchPrices: async () => parseBitgetPrices(await get('bitget', `${BG}/api/v2/spot/market/tickers`, timeouts.callMs)),
    },
  ];
}
