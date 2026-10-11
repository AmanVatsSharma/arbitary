import { BadRequestException, ServiceUnavailableException } from '@nestjs/common';
import { DatabaseUnavailableError } from '../database/database.service';
import { DataController } from './data.controller';

const req = { headers: { 'x-real-ip': '203.0.113.9' } };

function make() {
  const db = {
    dataStats: jest.fn(async () => ({ tables: [{ table: 'arb_shadow', label: 'Gaps the scanner saw', rows: 3, oldestAt: 1, newestAt: 2, bytes: 8192 }] })),
    pruneOlderThan: jest.fn(async () => 12),
    loadShadow: jest.fn(async () => []),
    loadTrades: jest.fn(async () => []),
  };
  const audit = { record: jest.fn(async () => undefined) };
  const res = { setHeader: jest.fn() };
  return { c: new DataController(db as never, audit as never, () => 1_791_000_000_000), db, audit, res };
}

describe('DataController', () => {
  it('reports the stats of the history tables', async () => {
    const { c } = make();
    expect((await c.stats()).tables[0]).toMatchObject({ table: 'arb_shadow', rows: 3 });
  });

  it('deletes history older than the given days from one table, tells how many rows went, and records it', async () => {
    const { c, db, audit } = make();
    const out = await c.prune({ table: 'arb_shadow', olderThanDays: 30 }, req);
    expect(db.pruneOlderThan).toHaveBeenCalledWith('arb_shadow', 1_791_000_000_000 - 30 * 86_400_000);
    expect(out).toEqual({ table: 'arb_shadow', olderThanDays: 30, deleted: 12 });
    expect(audit.record).toHaveBeenCalledWith(expect.objectContaining({ action: 'data.prune', outcome: 'ok', ip: '203.0.113.9', detail: expect.objectContaining({ table: 'arb_shadow', deleted: 12 }) }));
  });

  it('refuses a table that is not a history table, and a silly number of days, before touching the database', async () => {
    const { c, db } = make();
    await expect(c.prune({ table: 'arb_orders', olderThanDays: 30 }, req)).rejects.toBeInstanceOf(BadRequestException);
    await expect(c.prune({ table: 'arb_shadow', olderThanDays: 0 }, req)).rejects.toBeInstanceOf(BadRequestException);
    expect(db.pruneOlderThan).not.toHaveBeenCalled();
  });

  it('answers 503 when the database is down: a delete is never silently skipped', async () => {
    const { c, db } = make();
    db.pruneOlderThan.mockRejectedValue(new DatabaseUnavailableError());
    await expect(c.prune({ table: 'arb_shadow', olderThanDays: 30 }, req)).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it('exports the shadow records as a CSV download for the hours asked', async () => {
    const { c, db, res } = make();
    const csv = await c.export({ table: 'shadow', hours: '48' }, res as never);
    expect(db.loadShadow).toHaveBeenCalledWith(1_791_000_000_000 - 48 * 3_600_000, 20_000);
    expect(csv.split('\r\n')[0]).toMatch(/^opened_utc,closed_utc,symbol/);
    expect(res.setHeader).toHaveBeenCalledWith('Content-Type', 'text/csv; charset=utf-8');
    expect(res.setHeader).toHaveBeenCalledWith('Content-Disposition', expect.stringMatching(/attachment; filename="arbitary-shadow-\d{8}\.csv"/));
  });

  it('exports the trades the same way, and refuses an unknown table', async () => {
    const { c, db, res } = make();
    const csv = await c.export({ table: 'trades' }, res as never);
    expect(db.loadTrades).toHaveBeenCalledWith(1_791_000_000_000 - 168 * 3_600_000, 20_000);
    expect(csv.split('\r\n')[0]).toMatch(/^time_utc,mode,symbol/);
    await expect(c.export({ table: 'orders' }, res as never)).rejects.toBeInstanceOf(BadRequestException);
  });
});
