/*
 * Pre-deploy database rehearsal. Copy this file into the STAGED api directory on the server (next to
 * dist-temp/ and .env) and run it with the server's Node:   node db-dry-run.cjs
 *
 * It runs the real compiled database/settings code against the real Postgres inside ONE transaction that
 * is always rolled back, then proves from a fresh connection that nothing persisted. Use it before any
 * deploy that changes SQL or schema (the unit tests only exercise SQL against a fake pool).
 * It reads DATABASE_URL from the .env beside it and never prints it. It never contacts Binance.
 * Update the steps when you add tables or queries.
 */
const assert = require('node:assert/strict');
require('dotenv').config({ path: __dirname + '/.env' });
const { Client } = require('pg');
const { DatabaseService } = require('./dist-temp/src/app/database/database.service');
const { CredentialsRepository } = require('./dist-temp/src/app/settings/credentials.repository');
const { LimitsService } = require('./dist-temp/src/app/settings/limits.service');
const { AuditService } = require('./dist-temp/src/app/settings/audit.service');

const NEW_TABLES = ['arb_credentials', 'arb_settings', 'arb_audit_log'];
const ALL_TABLES = ['arb_orders', 'arb_fills', 'arb_pnl_reports', ...NEW_TABLES];

async function snapshot(client) {
  const tables = (await client.query(
    `select table_name from information_schema.tables where table_schema='public' and table_name like 'arb\\_%' order by 1`,
  )).rows.map((r) => r.table_name);
  const cols = (await client.query(
    `select column_name from information_schema.columns where table_name='arb_orders' order by ordinal_position`,
  )).rows.map((r) => r.column_name);
  return { tables, ordersHasNotional: cols.includes('notional_usd') };
}

(async () => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL missing');
  const before = await (async () => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); const s = await snapshot(c); await c.end(); return s; })();
  console.log('BEFORE  tables:', before.tables.join(','), '| arb_orders.notional_usd:', before.ordersHasNotional);

  const client = new Client({ connectionString: process.env.DATABASE_URL });
  await client.connect();
  await client.query('BEGIN');
  const steps = [];
  const ok = (name, detail = '') => { steps.push(name); console.log('  ok  ', name, detail); };

  try {
    const db = new DatabaseService();
    // Everything the real service runs goes through this one transaction. Errors must be visible
    // here, so the best-effort query() is replaced by a throwing one.
    db.pool = { query: (t, p) => client.query(t, p), end: async () => undefined };
    db.ready = true;
    db.query = (t, p) => client.query(t, p);

    await db.migrate();
    ok('migrate: the real schema DDL');
    await db.migrate();
    ok('migrate again: idempotent');

    const after = await snapshot(client);
    for (const t of ALL_TABLES) assert.ok(after.tables.includes(t), `missing table ${t}`);
    assert.ok(after.ordersHasNotional, 'arb_orders.notional_usd missing');
    ok('all six tables exist, arb_orders.notional_usd added');

    await db.saveOrder({ id: 'dry-1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002, status: 'submitted', requestedSize: 0.002, filledSize: 0, notionalUsd: 120 });
    await db.saveOrder({ id: 'dry-1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002, status: 'filled', requestedSize: 0.002, filledSize: 0.002, avgFillPrice: 60000, notionalUsd: 120 });
    ok('saveOrder: insert then upsert');
    await db.saveFill({ id: 'dry-f1', orderId: 'dry-1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', price: 60000, size: 0.002, fee: 0.000002, feeAsset: 'BTC' });
    ok('saveFill');
    await db.savePnlReport({ tradeId: 'dry-1', pnl: 1, pnlPct: 0.1, profitable: true, fee: 0.1, netPnl: 0.9 });
    ok('savePnlReport');

    const fills = await db.loadFills(10);
    assert.equal(fills.length, 1);
    ok('loadFills', `(${fills.length} row)`);
    assert.equal((await db.loadPnlReports(10)).length, 1);
    ok('loadPnlReports');
    const spent = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    assert.equal(spent, 120);
    ok('dailyNotionalSince counts the order', `(= ${spent})`);
    const counts = await db.orderStatusCounts();
    assert.equal(counts.placed, 1);
    assert.equal(counts.filled, 1);
    ok('orderStatusCounts', JSON.stringify({ placed: counts.placed, filled: counts.filled }));

    const creds = new CredentialsRepository(db);
    const verifiedAt = new Date();
    await creds.put({ exchange: 'binance', apiKeyEnc: Buffer.from('enc-key'), apiSecretEnc: Buffer.from('enc-secret'), keyHint: 'AAAA', masterKeyId: 'dry', permissions: { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true }, verifiedAt });
    const got = await creds.get('binance');
    assert.equal(got.keyHint, 'AAAA');
    assert.deepEqual([...got.apiKeyEnc], [...Buffer.from('enc-key')], 'bytea round trip');
    assert.equal(got.permissions.withdrawalsEnabled, false);
    ok('credentials put/get: bytea and jsonb round trip');
    await creds.put({ exchange: 'binance', apiKeyEnc: Buffer.from('enc-key2'), apiSecretEnc: Buffer.from('enc-secret2'), keyHint: 'BBBB', masterKeyId: 'dry', permissions: { spotTrading: true, withdrawalsEnabled: false, ipRestricted: false }, verifiedAt });
    assert.equal((await creds.get('binance')).keyHint, 'BBBB');
    ok('credentials put again: replaces the single stored key');
    await creds.delete('binance');
    assert.equal(await creds.get('binance'), null);
    ok('credentials delete');

    const limits = new LimitsService(db);
    const saved = await limits.put({ symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 });
    assert.deepEqual(await limits.get(), saved);
    ok('limits put/get', JSON.stringify(saved));

    const audit = new AuditService(db);
    await audit.record({ ip: '203.0.113.9', action: 'dryrun.test', outcome: 'ok', detail: { keyHint: 'AAAA', apiSecret: 'must-be-redacted' } });
    const recent = await audit.recent(5, 'dryrun.');
    assert.equal(recent.length, 1, 'audit row was not written (error was swallowed)');
    assert.ok(!JSON.stringify(recent).includes('must-be-redacted'), 'secret leaked into audit log');
    ok('audit record/recent, secret redacted', `(ip shown as ${recent[0].ip})`);
  } catch (e) {
    console.error('\nDRY RUN FAILED after steps:', steps.length, '\n', e && e.stack ? e.stack : e);
    await client.query('ROLLBACK').catch(() => undefined);
    await client.end();
    process.exit(1);
  }

  await client.query('ROLLBACK');
  await client.end();
  console.log('ROLLED BACK.');

  const c2 = new Client({ connectionString: process.env.DATABASE_URL });
  await c2.connect();
  const final = await snapshot(c2);
  const rows = (await c2.query('select count(*)::int n from arb_orders')).rows[0].n;
  await c2.end();
  console.log('AFTER   tables:', final.tables.join(','), '| arb_orders.notional_usd:', final.ordersHasNotional, '| arb_orders rows:', rows);
  assert.deepEqual(final, before, 'rollback did not restore the schema');
  assert.equal(rows, 0, 'dry-run data persisted');
  console.log(`\nPASS: ${steps.length} steps ran on the real code and real Postgres; nothing persisted.`);
})().catch((e) => { console.error('ERROR', e && e.stack ? e.stack : e); process.exit(1); });
