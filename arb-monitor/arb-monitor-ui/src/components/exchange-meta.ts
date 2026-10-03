/* Exchange display metadata — colours, labels, endpoints */

import type { ExchangeType } from '@arb-monitor/shared-types';

export interface ExchangeMeta {
  label: string;
  color: string;
  wsEndpoint: string;
  restEndpoint: string;
}

export const EXCHANGE_META: Record<string, ExchangeMeta> = {
  binance: {
    label: 'Binance',
    color: 'var(--binance)',
    wsEndpoint: 'wss://stream.binance.com:9443/ws',
    restEndpoint: 'https://api.binance.com',
  },
  okx: {
    label: 'OKX',
    color: 'var(--okx)',
    wsEndpoint: 'wss://ws.okx.com:8443/public',
    restEndpoint: 'https://www.okx.com',
  },
  kucoin: {
    label: 'KuCoin',
    color: 'var(--kucoin)',
    wsEndpoint: 'wss://push-private.kucoin.com/endpoint',
    restEndpoint: 'https://api.kucoin.com',
  },
  mexc: {
    label: 'MEXC',
    color: 'var(--mexc)',
    wsEndpoint: 'wss://wbs.mexc.com/ws',
    restEndpoint: 'https://api.mexc.com',
  },
};

export const EXCHANGE_KEYS = Object.keys(EXCHANGE_META);

export const EXCHANGE_ORDER: Array<ExchangeType> = EXCHANGE_KEYS as Array<ExchangeType>;
