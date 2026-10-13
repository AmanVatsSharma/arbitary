import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { HistoryController } from './history.controller';

const NOW = Date.parse('2026-10-13T12:00:00.000Z');
const req = { headers: { 'x-real-ip': '203.0.113.9' } };

function make() {
  const history = {
    orders: jest.fn(async (q: any) => ({ from: q.from, to: q.to, total: 0, items: [] })),
    pairs: jest.fn(async () => []),
    days: jest.fn(async () => []),
    exportOrders: jest.fn(async () => []),
    refresh: jest.fn(async () => ({ checked: 2, updated: 1, skipped: 0 })),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const res = { setHeader: jest.fn() };
  return { c: new HistoryController(history as never, audit as never, () => NOW), history, audit, res };
}

describe('HistoryController', () => {
  it('lists the orders of today by default, with the filters it was given', async () => {
    const { c, history } = make();
    await c.orders({});
    expect(history.orders).toHaveBeenCalledWith(expect.objectContaining({ from: '2026-10-13', to: '2026-10-13', statusGroup: 'all', limit: 100, offset: 0 }));
    await c.orders({ day: '2026-10-12', exchange: 'okx', status: 'failed' });
    expect(history.orders).toHaveBeenLastCalledWith(expect.objectContaining({ from: '2026-10-12', to: '2026-10-12', exchange: 'okx', statusGroup: 'failed' }));
  });

  it('refuses a bad query before it reads anything', async () => {
    const { c, history } = make();
    await expect(c.orders({ status: 'weird' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.pairs({ from: '2026-10-14' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.days({ days: '500' })).rejects.toBeInstanceOf(BadRequestException);
    expect(history.orders).not.toHaveBeenCalled();
    expect(history.pairs).not.toHaveBeenCalled();
    expect(history.days).not.toHaveBeenCalled();
  });

  it('gives the daily summary for the last 30 days by default', async () => {
    const { c, history } = make();
    await c.days({});
    expect(history.days).toHaveBeenCalledWith(30);
  });

  it('answers 503 when the database is down, so an empty page is never mistaken for no orders', async () => {
    const { c, history } = make();
    history.orders.mockRejectedValue(new DatabaseUnavailableError());
    history.days.mockRejectedValue(new DatabaseUnavailableError());
    history.pairs.mockRejectedValue(new DatabaseUnavailableError());
    await expect(c.orders({})).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(c.days({})).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(c.pairs({})).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('downloads the orders as a CSV named for the days it covers', async () => {
    const { c, res } = make();
    const csv = await c.export({ from: '2026-10-11', to: '2026-10-13' }, res as never);
    expect(csv.split('\r\n')[0]).toMatch(/^time_utc,day,exchange,symbol/);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', 'attachment; filename="arbitary-orders-20261011-20261013.csv"');
  });

  it('checks the open orders with the exchanges, and records that it did', async () => {
    const { c, audit } = make();
    const out = await c.refresh(req);
    expect(out).toEqual({ checked: 2, updated: 1, skipped: 0 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'history.refresh', outcome: 'ok', ip: '203.0.113.9', detail: { checked: 2, updated: 1, skipped: 0 } }));
  });
});
