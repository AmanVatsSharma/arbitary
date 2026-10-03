import type { ExchangeType } from '@arb-monitor/shared-types';

export interface ExchangeMeta {
  label: string;
  /** CSS colour for the 8px marker square. */
  color: string;
}

/** Display metadata for the venues the dashboard quotes. Only Binance can place orders. */
export const EXCHANGE_META: Record<string, ExchangeMeta> = {
  binance: { label: 'Binance', color: 'var(--ex-binance)' },
  okx: { label: 'OKX', color: 'var(--ex-okx)' },
  kucoin: { label: 'KuCoin', color: 'var(--ex-kucoin)' },
  mexc: { label: 'MEXC', color: 'var(--ex-mexc)' },
};

export const EXCHANGE_ORDER = Object.keys(EXCHANGE_META) as ExchangeType[];

/** Label for any exchange id, falling back to the raw id for a venue this build does not know. */
export const exchangeLabel = (id: string): string => EXCHANGE_META[id]?.label ?? id;
export const exchangeColor = (id: string): string => EXCHANGE_META[id]?.color ?? 'var(--text-tertiary)';
