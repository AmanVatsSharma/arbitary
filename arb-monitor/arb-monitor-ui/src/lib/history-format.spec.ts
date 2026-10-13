import type { HistoryOrder } from '@arb-monitor/shared-types';
import {
  dayLabel, defaultFilters, feeLabel, filtersActive, filtersToQuery, fillText, isFutureDay, netTone, pairStatusLabel, shiftDay, sourceLabel, statusLabel, statusTone,
} from './history-format';

const order = (over: Partial<HistoryOrder> = {}): HistoryOrder => ({
  id: 'o1', at: Date.parse('2026-10-13T10:00:00Z'), updatedAt: 0, exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.00006, price: null,
  status: 'filled', filledSize: 0.00006, avgFillPrice: 83570.84, notionalUsd: 5.01, filledUsd: 5.014, feeUsd: 0.0025, reason: null, source: 'manual', pairId: null,
  exchangeOrderId: 'X1', fills: [{ id: 'f', orderId: 'o1', at: 0, price: 1, size: 1, fee: 0.0025, feeAsset: 'USDT', feeUsd: 0.0025 }], stale: false, ...over,
});

describe('days', () => {
  it('moves a day forward and back across a month and a year', () => {
    expect(shiftDay('2026-10-13', -1)).toBe('2026-10-12');
    expect(shiftDay('2026-10-01', -1)).toBe('2026-09-30');
    expect(shiftDay('2026-12-31', 1)).toBe('2027-01-01');
  });

  it('names a day for people: Today, Yesterday, then the weekday and date', () => {
    expect(dayLabel('2026-10-13', '2026-10-13')).toBe('Today, Tue 13 Oct 2026');
    expect(dayLabel('2026-10-12', '2026-10-13')).toBe('Yesterday, Mon 12 Oct 2026');
    expect(dayLabel('2026-10-10', '2026-10-13')).toBe('Sat 10 Oct 2026');
  });

  it('knows a day that has not happened yet', () => {
    expect(isFutureDay('2026-10-14', '2026-10-13')).toBe(true);
    expect(isFutureDay('2026-10-13', '2026-10-13')).toBe(false);
  });
});

describe('labels', () => {
  it('says each ledger state in plain words, with a tone', () => {
    expect(statusLabel('filled')).toBe('Filled');
    expect(statusLabel('partially_filled')).toBe('Partly filled');
    expect(statusLabel('submitted')).toBe('Open');
    expect(statusLabel('open')).toBe('Open');
    expect(statusLabel('pending')).toBe('Sending');
    expect(statusLabel('cancelled')).toBe('Cancelled');
    expect(statusLabel('failed')).toBe('Failed');
    expect(statusLabel('unknown')).toBe('Not confirmed');
    expect(statusTone('filled')).toBe('buy');
    expect(statusTone('failed')).toBe('sell');
    expect(statusTone('unknown')).toBe('warn');
    expect(statusTone('submitted')).toBe('accent');
    expect(statusTone('cancelled')).toBe('neutral');
  });

  it('says where an order came from and how a pair ended', () => {
    expect(sourceLabel('manual')).toBe('Order ticket');
    expect(sourceLabel('pair')).toBe('Two-leg ticket');
    expect(sourceLabel('trader')).toBe('Auto-trader');
    expect(pairStatusLabel('complete')).toBe('Complete');
    expect(pairStatusLabel('exposed')).toBe('Coin left over');
    expect(pairStatusLabel('failed')).toBe('Nothing filled');
    expect(pairStatusLabel('open')).toBe('Still open');
  });

  it('colours a result by its sign only', () => {
    expect(netTone(0.03)).toBe('buy');
    expect(netTone(-0.03)).toBe('sell');
    expect(netTone(0)).toBeUndefined();
  });
});

describe('what traded and what it cost', () => {
  it('writes the filled size at its average price, or a dash when nothing filled', () => {
    expect(fillText(order())).toBe('0.00006 at 83,570.84');
    expect(fillText(order({ status: 'cancelled', filledSize: 0, avgFillPrice: null }))).toBe('-');
    expect(fillText(order({ filledSize: 0.5, avgFillPrice: null }))).toBe('0.5');
  });

  it('writes the fee in dollars, a dash with no fills, and says when a fee was paid in something that is not dollars', () => {
    expect(feeLabel(order())).toBe('$0.0025');
    expect(feeLabel(order({ fills: [], feeUsd: null }))).toBe('-');
    expect(feeLabel(order({ feeUsd: null }))).toBe('not in USD');
    expect(feeLabel(order({ feeUsd: 0 }))).toBe('$0.00');
  });
});

describe('filters', () => {
  it('starts on today with nothing else filtered', () => {
    expect(defaultFilters('2026-10-13')).toEqual({ day: '2026-10-13', exchange: '', status: 'all', side: '', symbol: '', source: '' });
    expect(filtersActive(defaultFilters('2026-10-13'))).toBe(false);
  });

  it('is active as soon as anything but the day is set', () => {
    expect(filtersActive({ ...defaultFilters('2026-10-13'), status: 'failed' })).toBe(true);
    expect(filtersActive({ ...defaultFilters('2026-10-13'), symbol: 'btc' })).toBe(true);
    expect(filtersActive({ ...defaultFilters('2026-10-13'), day: '2026-10-01' })).toBe(false);
  });

  it('writes only what is set into the address of the request, with the paging', () => {
    expect(filtersToQuery(defaultFilters('2026-10-13'), 100, 0)).toBe('day=2026-10-13&limit=100&offset=0');
    expect(filtersToQuery({ day: '2026-10-12', exchange: 'okx', status: 'failed', side: 'sell', symbol: ' btc ', source: 'trader' }, 50, 100)).toBe(
      'day=2026-10-12&exchange=okx&status=failed&side=sell&symbol=BTC&source=trader&limit=50&offset=100',
    );
  });

  it('drops a symbol that could not be a symbol rather than sending it', () => {
    expect(filtersToQuery({ ...defaultFilters('2026-10-13'), symbol: 'btc;drop' }, 10, 0)).toBe('day=2026-10-13&limit=10&offset=0');
  });
});
