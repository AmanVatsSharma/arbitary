import type { PairResult, TradeStatus } from '@arb-monitor/shared-types';

const EPS = 1e-9;

/** A leftover worth less than this (USDT), or than 0.2% of the trade, is rounding between the exchanges' lot sizes. */
export const DUST_MIN_USD = 0.5;
export const DUST_FRACTION = 0.002;

/**
 * What a live pair made, from its fills and the taker fees (the legs are market orders): what was sold after its fee
 * minus what was bought with its fee, on the quantity both legs filled. Quantities that differ leave a leftover, which
 * is reported, not valued. A one-sided fill that the automatic close flattened again lost at least the fees of the
 * round trip on the leg that filled; that is the estimate used. Null when a fill has no price.
 */
export function realizedProfit(
  result: PairResult,
  fees: { buyBps: number; sellBps: number },
): { profitUsd: number | null; matchedQty: number; leftoverQty: number } {
  const { buy, sell } = result.legs;
  const bought = buy.filledSize;
  const sold = sell.filledSize;
  const matchedQty = Math.min(bought, sold);
  const leftoverQty = Math.abs(bought - sold);

  if (matchedQty <= EPS) {
    if (bought <= EPS && sold <= EPS) return { profitUsd: 0, matchedQty: 0, leftoverQty: 0 };
    if (result.autoClose?.sent) {
      const filled = bought > EPS ? buy : sell;
      const price = filled.avgFillPrice;
      const feeBps = bought > EPS ? fees.buyBps : fees.sellBps;
      return { profitUsd: price === undefined ? null : -((filled.filledSize * price * feeBps * 2) / 10_000), matchedQty: 0, leftoverQty };
    }
    return { profitUsd: null, matchedQty: 0, leftoverQty };
  }
  if (buy.avgFillPrice === undefined || sell.avgFillPrice === undefined) return { profitUsd: null, matchedQty, leftoverQty };
  const profitUsd = matchedQty * (sell.avgFillPrice * (1 - fees.sellBps / 10_000) - buy.avgFillPrice * (1 + fees.buyBps / 10_000));
  return { profitUsd, matchedQty, leftoverQty };
}

export function statusOf(result: PairResult, notionalUsd: number, price: number): TradeStatus {
  if (result.outcome === 'filled_both') return 'filled_both';
  const oneSided = (result.legs.buy.filledSize > EPS) !== (result.legs.sell.filledSize > EPS);
  if (result.outcome === 'none') return result.autoClose?.sent && oneSided ? 'error' : 'none';
  // exposed
  const ex = result.exposure;
  if (!ex || ex.uncertain || !ex.close) return 'exposed';
  const value = ex.close.size * price;
  return value <= Math.max(DUST_MIN_USD, DUST_FRACTION * notionalUsd) ? 'exposed_dust' : 'exposed';
}

/** A plain-language note for the trade list: why a leg failed, what was left over, how the automatic close went. */
export function noteOf(result: PairResult): string | null {
  const parts: string[] = [];
  for (const l of [result.legs.buy, result.legs.sell]) {
    if (l.error) parts.push(`${l.side} on ${l.exchange}: ${l.error.message}`);
  }
  if (result.exposure) parts.push(result.exposure.description);
  if (result.autoClose) parts.push(result.autoClose.sent ? 'The leftover was closed automatically.' : `The automatic close failed: ${result.autoClose.error?.message ?? 'unknown reason'}`);
  return parts.length > 0 ? parts.join(' ') : null;
}
