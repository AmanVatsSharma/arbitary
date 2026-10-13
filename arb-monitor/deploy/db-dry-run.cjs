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
const { ArbitrageSettingsService, SettingsValidationError } = require('./dist-temp/src/app/trader/settings.service');

const NEW_TABLES = ['arb_credentials', 'arb_settings', 'arb_audit_log', 'arb_shadow', 'arb_bot_trades'];
const ALL_TABLES = ['arb_orders', 'arb_fills', 'arb_pnl_reports', ...NEW_TABLES];

async function snapshot(client) {
  const tables = (await client.query(
    `select table_name from information_schema.tables where table_schema='public' and table_name like 'arb\\_%' order by 1`,
  )).rows.map((r) => r.table_name);
  const cols = (await client.query(
    `select column_name from information_schema.columns where table_name='arb_orders' order by ordinal_position`,
  )).rows.map((r) => r.column_name);
  const credCols = (await client.query(
    `select column_name from information_schema.columns where table_name='arb_credentials' order by ordinal_position`,
  )).rows.map((r) => r.column_name);
  const indexes = (await client.query(`select indexname from pg_indexes where tablename='arb_orders'`)).rows.map((r) => r.indexname);
  const ledgerColumns = ['exchange_order_id', 'reason', 'source', 'pair_id'].filter((c) => cols.includes(c));
  const ledgerIndexes = ['arb_orders_exchange_order_idx', 'arb_orders_pair_idx'].filter((i) => indexes.includes(i));
  return { tables, ordersHasNotional: cols.includes('notional_usd'), credentialsHasPassphrase: credCols.includes('api_passphrase_enc'), ledgerColumns, ledgerIndexes };
}

(async () => {
  assert.ok(process.env.DATABASE_URL, 'DATABASE_URL missing');
  const before = await (async () => { const c = new Client({ connectionString: process.env.DATABASE_URL }); await c.connect(); const s = await snapshot(c); await c.end(); return s; })();
  // Real orders may exist by now (the first real ones were placed on 2026-10-13): count them, and assert only on what this run adds.
  const baseline = await (async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const r = (await c.query('select (select count(*)::int from arb_orders) o, (select count(*)::int from arb_fills) f, (select count(*)::int from arb_pnl_reports) p')).rows[0];
    await c.end();
    return r;
  })();
  console.log('BEFORE  real rows: orders', baseline.o, '| fills', baseline.f, '| pnl reports', baseline.p);
  console.log('BEFORE  tables:', before.tables.join(','), '| arb_orders.notional_usd:', before.ordersHasNotional, '| arb_credentials.api_passphrase_enc:', before.credentialsHasPassphrase);
  console.log('BEFORE  ledger columns on arb_orders:', before.ledgerColumns.join(',') || '(none yet)', '| ledger indexes:', before.ledgerIndexes.join(',') || '(none yet)');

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
    assert.ok(after.credentialsHasPassphrase, 'arb_credentials.api_passphrase_enc missing');
    ok('all eight tables exist (arb_shadow and arb_bot_trades are new), arb_orders.notional_usd and arb_credentials.api_passphrase_enc added');
    assert.deepEqual(after.ledgerColumns, ['exchange_order_id', 'reason', 'source', 'pair_id'], 'arb_orders ledger columns missing after migrate');
    assert.deepEqual(after.ledgerIndexes, ['arb_orders_exchange_order_idx', 'arb_orders_pair_idx'], 'arb_orders ledger indexes missing after migrate');
    ok('arb_orders has exchange_order_id, reason, source and pair_id, and the two ledger indexes');

    const spentBase = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    const countsBase = await db.orderStatusCounts();
    await db.saveOrder({ id: 'dry-1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002, status: 'submitted', requestedSize: 0.002, filledSize: 0, notionalUsd: 120 });
    await db.saveOrder({ id: 'dry-1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.002, status: 'filled', requestedSize: 0.002, filledSize: 0.002, avgFillPrice: 60000, notionalUsd: 120 });
    ok('saveOrder: insert then upsert');
    await db.saveFill({ id: 'dry-f1', orderId: 'dry-1', exchange: 'binance', symbol: 'BTCUSDT', side: 'buy', price: 60000, size: 0.002, fee: 0.000002, feeAsset: 'BTC' });
    ok('saveFill');
    await db.savePnlReport({ tradeId: 'dry-1', pnl: 1, pnlPct: 0.1, profitable: true, fee: 0.1, netPnl: 0.9 });
    ok('savePnlReport');

    const fills = (await db.loadFills(5000)).filter((x) => JSON.stringify(x).includes('dry-f1'));
    assert.equal(fills.length, 1);
    ok('loadFills', `(${fills.length} row of this run)`);
    assert.equal((await db.loadPnlReports(5000)).filter((x) => JSON.stringify(x).includes('dry-1')).length, 1);
    ok('loadPnlReports');
    const spent = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    assert.ok(Math.abs(spent - spentBase - 120) < 1e-9, 'the order adds 120 to the daily total');
    ok('dailyNotionalSince counts the order', `(+${spent - spentBase})`);
    const counts = await db.orderStatusCounts();
    assert.equal(counts.placed - countsBase.placed, 1);
    assert.equal(counts.filled - countsBase.filled, 1);
    ok('orderStatusCounts', JSON.stringify({ placed: counts.placed - countsBase.placed, filled: counts.filled - countsBase.filled }));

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

    // One row per exchange; the passphrase column carries bytes for KuCoin/OKX and null for the rest.
    const perm = { spotTrading: true, withdrawalsEnabled: false, ipRestricted: true };
    await creds.put({ exchange: 'binance', apiKeyEnc: Buffer.from('b-key'), apiSecretEnc: Buffer.from('b-sec'), keyHint: 'BNBB', masterKeyId: 'dry', permissions: perm, verifiedAt });
    await creds.put({ exchange: 'kucoin', apiKeyEnc: Buffer.from('k-key'), apiSecretEnc: Buffer.from('k-sec'), apiPassphraseEnc: Buffer.from('k-pass'), keyHint: 'KUKU', masterKeyId: 'dry', permissions: perm, verifiedAt });
    await creds.put({ exchange: 'okx', apiKeyEnc: Buffer.from('o-key'), apiSecretEnc: Buffer.from('o-sec'), apiPassphraseEnc: Buffer.from('o-pass'), keyHint: 'OKOK', masterKeyId: 'dry', permissions: perm, verifiedAt });
    await creds.put({ exchange: 'mexc', apiKeyEnc: Buffer.from('m-key'), apiSecretEnc: Buffer.from('m-sec'), keyHint: 'MXMX', masterKeyId: 'dry', permissions: perm, verifiedAt });
    await creds.put({ exchange: 'bitget', apiKeyEnc: Buffer.from('g-key'), apiSecretEnc: Buffer.from('g-sec'), apiPassphraseEnc: Buffer.from('g-pass'), keyHint: 'BGBG', masterKeyId: 'dry', permissions: { ...perm, withdrawalsUnknown: true }, verifiedAt });
    assert.deepEqual([...(await creds.get('bitget')).apiPassphraseEnc], [...Buffer.from('g-pass')], 'bitget passphrase bytea round trip');
    assert.equal((await creds.get('bitget')).permissions.withdrawalsUnknown, true, 'bitget permissions jsonb round trip');
    const kc = await creds.get('kucoin');
    assert.deepEqual([...kc.apiPassphraseEnc], [...Buffer.from('k-pass')], 'passphrase bytea round trip');
    assert.equal((await creds.get('binance')).apiPassphraseEnc, null, 'binance has no passphrase');
    assert.equal((await creds.get('mexc')).apiPassphraseEnc, null, 'mexc has no passphrase');
    assert.equal((await creds.get('okx')).keyHint, 'OKOK');
    ok('credentials for five exchanges coexist (Bitget included); passphrase bytes round trip, null where there is none');
    await creds.put({ exchange: 'kucoin', apiKeyEnc: Buffer.from('k-key2'), apiSecretEnc: Buffer.from('k-sec2'), keyHint: 'KUK2', masterKeyId: 'dry', permissions: perm, verifiedAt });
    assert.equal((await creds.get('kucoin')).apiPassphraseEnc, null, 're-saving without a passphrase clears the old one');
    ok('credentials re-save without a passphrase clears the stored one');
    await creds.delete('kucoin'); await creds.delete('okx'); await creds.delete('mexc'); await creds.delete('binance'); await creds.delete('bitget');
    ok('credentials cleanup');

    // Orders on other exchanges, as the two-leg ticket writes them.
    await db.saveOrder({ id: 'dry-2', exchange: 'okx', symbol: 'BTCUSDT', side: 'buy', type: 'market', size: 0.001, status: 'filled', requestedSize: 0.001, filledSize: 0.001, avgFillPrice: 60000, notionalUsd: 60 });
    await db.saveOrder({ id: 'dry-3', exchange: 'mexc', symbol: 'BTCUSDT', side: 'sell', type: 'market', size: 0.001, status: 'unknown', requestedSize: 0.001, filledSize: 0, notionalUsd: 60 });
    const spent2 = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    assert.ok(Math.abs(spent2 - spentBase - 240) < 1e-9, 'daily total counts every exchange (120 + 60 + 60, unknown included)');
    ok('orders on okx and mexc counted in the daily total', `(+${spent2 - spentBase})`);

    // Any-symbol trading: the markets with an unfinished order (the open-orders list reads them), per exchange.
    const openBefore = { binance: await db.openOrderSymbols('binance'), kucoin: await db.openOrderSymbols('kucoin') };
    await db.saveOrder({ id: 'dry-4', exchange: 'binance', symbol: 'ETHUSDT', side: 'buy', type: 'limit', size: 0.5, price: 2000, status: 'open', requestedSize: 0.5, filledSize: 0, notionalUsd: 1000 });
    await db.saveOrder({ id: 'dry-5', exchange: 'binance', symbol: 'SOLUSDT', side: 'sell', type: 'limit', size: 2, price: 150, status: 'partially_filled', requestedSize: 2, filledSize: 1, notionalUsd: 300 });
    await db.saveOrder({ id: 'dry-6', exchange: 'binance', symbol: 'XRPUSDT', side: 'buy', type: 'limit', size: 10, price: 0.5, status: 'cancelled', requestedSize: 10, filledSize: 0, notionalUsd: 5 });
    const openBinance = (await db.openOrderSymbols('binance')).sort();
    assert.deepEqual(openBinance, [...new Set([...openBefore.binance, 'ETHUSDT', 'SOLUSDT'])].sort(), 'only markets with an unfinished order (not filled, not cancelled)');
    assert.ok((await db.openOrderSymbols('mexc')).includes('BTCUSDT'), 'an unconfirmed (unknown) order counts as unfinished');
    assert.deepEqual(await db.openOrderSymbols('kucoin'), openBefore.kucoin, 'an exchange this run placed nothing on is unchanged');
    ok('openOrderSymbols: unfinished markets per exchange, finished ones left out', JSON.stringify(openBinance));

    // Order history: the ledger columns round-trip, the day queries, reconciliation and cancel by exchange id.
    const hFrom = Date.now() - 120_000;
    const hTo = Date.now() + 120_000;
    const histMine = (r) => r.rows.filter((x) => x.id.startsWith('dry-h'));
    const spentH0 = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    await db.saveOrder({ id: 'dry-h1', exchange: 'okx', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.0001, price: 83000, status: 'failed', requestedSize: 0.0001, filledSize: 0, notionalUsd: 8.3, reason: 'refused (rehearsal)', source: 'manual' });
    await db.saveOrder({ id: 'dry-h2', exchange: 'mexc', symbol: 'XRPUSDT', side: 'sell', type: 'market', size: 4, status: 'submitted', requestedSize: 4, filledSize: 0, notionalUsd: 9.7, exchangeOrderId: 'DRY-EX-2', source: 'pair', pairId: 'pair_dry_1' });
    await db.saveOrder({ id: 'dry-h3', exchange: 'bitget', symbol: 'XRPUSDT', side: 'buy', type: 'market', size: 4, status: 'filled', requestedSize: 4, filledSize: 4, avgFillPrice: 2.41, notionalUsd: 9.64, exchangeOrderId: 'DRY-EX-3', source: 'pair', pairId: 'pair_dry_1' });
    await db.saveOrder({ id: 'dry-h4', exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.0001, price: 82000, status: 'submitted', requestedSize: 0.0001, filledSize: 0, notionalUsd: 50, exchangeOrderId: 'DRY-EX-4', source: 'manual' });
    // An upsert that carries none of the new fields must keep them (COALESCE): the order's later status update must not erase its source.
    await db.saveOrder({ id: 'dry-h2', exchange: 'mexc', symbol: 'XRPUSDT', side: 'sell', type: 'market', size: 4, status: 'submitted', requestedSize: 4, filledSize: 0, notionalUsd: 9.7 });
    await db.saveFill({ id: 'dry-hf3', orderId: 'dry-h3', exchange: 'bitget', symbol: 'XRPUSDT', side: 'buy', price: 2.41, size: 4, fee: 0.0096, feeAsset: 'USDT' });
    ok('saveOrder with exchangeOrderId, reason, source and pairId; a later upsert without them keeps them');

    const all = await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, statusGroup: 'all', limit: 500, offset: 0 });
    const mineAll = histMine(all);
    assert.equal(mineAll.length, 4, 'four rehearsal orders in the window');
    assert.ok(all.total >= 4, 'total counts every match');
    const h2 = mineAll.find((x) => x.id === 'dry-h2');
    assert.equal(h2.source, 'pair', 'source kept through the second upsert');
    assert.equal(h2.pairId, 'pair_dry_1');
    assert.equal(h2.exchangeOrderId, 'DRY-EX-2');
    const h1 = mineAll.find((x) => x.id === 'dry-h1');
    assert.equal(h1.reason, 'refused (rehearsal)', 'reason round-trips');
    assert.equal(h1.symbol, 'BTCUSDT');
    assert.equal(h1.price, 83000);
    assert.equal(mineAll.find((x) => x.id === 'dry-h3').avgFillPrice, 2.41);
    assert.equal(typeof h1.createdAt, 'number', 'times come back as epoch ms');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, statusGroup: 'failed', limit: 500, offset: 0 })).length, 1, 'failed group');
    assert.deepEqual(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, statusGroup: 'open', limit: 500, offset: 0 })).map((x) => x.id).sort(), ['dry-h2', 'dry-h4'], 'open group');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, statusGroup: 'filled', limit: 500, offset: 0 })).length, 1, 'filled group');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, source: 'pair', limit: 500, offset: 0 })).length, 2, 'source filter');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, exchange: 'okx', limit: 500, offset: 0 })).length, 1, 'exchange filter');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, side: 'sell', limit: 500, offset: 0 })).length, 1, 'side filter');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, symbol: 'xrp', limit: 500, offset: 0 })).length, 2, 'symbol filter, any case');
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hTo + 1000, toMs: hTo + 2000, limit: 500, offset: 0 })).length, 0, 'the time window excludes later orders');
    const paged = await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, limit: 1, offset: 0 });
    assert.equal(paged.rows.length, 1, 'limit');
    assert.equal(paged.total, all.total, 'total is the whole match, not the page');
    ok('queryLedgerOrders: window, status groups, source, exchange, side, symbol filters, paging and total');

    const pairLegs = (await db.queryPairOrders(hFrom, hTo)).filter((x) => x.id.startsWith('dry-h'));
    assert.deepEqual(pairLegs.map((x) => x.id).sort(), ['dry-h2', 'dry-h3'], 'both legs of the pair, and only them');
    ok('queryPairOrders: every leg of a pair placed in the window');

    const hFills = await db.loadLedgerFills(['dry-h3', 'dry-h1']);
    assert.equal(hFills.length, 1);
    assert.equal(hFills[0].feeAsset, 'USDT');
    assert.equal(hFills[0].fee, 0.0096);
    assert.equal(typeof hFills[0].filledAt, 'number');
    assert.deepEqual(await db.loadLedgerFills([]), [], 'no ids, no query');
    ok('loadLedgerFills: fills for the given orders');

    const openRows = (await db.openLedgerOrders(hFrom, 100)).filter((x) => x.id.startsWith('dry-h'));
    assert.deepEqual(openRows.map((x) => x.id).sort(), ['dry-h2', 'dry-h4'], 'orders that may still be working');
    ok('openLedgerOrders: only unfinished orders');

    await db.updateLedgerOrder('dry-h2', { status: 'filled', filledSize: 4, avgFillPrice: 2.418 });
    const h2b = histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, limit: 500, offset: 0 })).find((x) => x.id === 'dry-h2');
    assert.equal(h2b.status, 'filled');
    assert.equal(h2b.filledSize, 4);
    assert.equal(h2b.avgFillPrice, 2.418);
    assert.equal(h2b.source, 'pair', 'a reconcile keeps the source');
    await db.updateLedgerOrder('dry-h2', { status: 'filled', filledSize: 4 });
    assert.equal(histMine(await db.queryLedgerOrders({ fromMs: hFrom, toMs: hTo, limit: 500, offset: 0 })).find((x) => x.id === 'dry-h2').avgFillPrice, 2.418, 'no new average keeps the old one');
    ok('updateLedgerOrder: status, filled size and average price; no average given keeps the old one');

    const spentBeforeCancel = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    assert.equal(await db.markOrderCancelled('mexc', 'DRY-EX-4'), 1, 'an open order found by exchange id is cancelled');
    assert.equal(await db.markOrderCancelled('mexc', 'DRY-EX-4'), 0, 'already cancelled: nothing changes');
    assert.equal(await db.markOrderCancelled('bitget', 'DRY-EX-3'), 0, 'a filled order is never turned into cancelled');
    assert.equal(await db.markOrderCancelled('okx', 'DRY-EX-4'), 0, 'the exchange is part of the match');
    assert.equal(await db.markOrderCancelled('mexc', 'NO-SUCH-ID'), 0, 'an unknown id changes nothing');
    const spentAfterCancel = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    assert.ok(Math.abs(spentBeforeCancel - spentAfterCancel - 50) < 1e-9, 'a cancelled order that traded nothing leaves the daily total');
    assert.ok(Math.abs(spentAfterCancel - spentH0 - (9.7 + 9.64)) < 1e-9, 'failed orders never counted; the open and filled ones still do');
    ok('markOrderCancelled by exchange id, and a cancelled order with no fill stops counting toward the daily limit', '(-' + (spentBeforeCancel - spentAfterCancel) + ')');

    await db.saveOrder({ id: 'dry-h5', exchange: 'mexc', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.0002, price: 82000, status: 'cancelled', requestedSize: 0.0002, filledSize: 0.0001, avgFillPrice: 82000, notionalUsd: 16.4, exchangeOrderId: 'DRY-EX-5' });
    const spentPartial = await db.dailyNotionalSince(new Date(Date.now() - 3600_000));
    assert.ok(Math.abs(spentPartial - spentAfterCancel - 16.4) < 1e-9, 'a cancelled order that partly filled still counts');
    ok('a cancelled order that partly filled still counts toward the daily limit');

    const limits = new LimitsService(db);
    const saved = await limits.put({ symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000 });
    assert.deepEqual(await limits.get(), saved);
    ok('limits put/get', JSON.stringify(saved));
    const widened = await limits.put({ symbols: ['BTCUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000, allowAnySymbol: true, maxSpreadBps: 50, minVolume24hUsd: 250000 });
    assert.deepEqual(await limits.get(), widened);
    assert.equal(widened.allowAnySymbol, true);
    assert.equal(widened.maxSpreadBps, 50);
    assert.equal(widened.minVolume24hUsd, 250000);
    ok('limits put/get with the any-symbol and thin-market fields', JSON.stringify(widened));

    const audit = new AuditService(db);
    await audit.record({ ip: '203.0.113.9', action: 'dryrun.test', outcome: 'ok', detail: { keyHint: 'AAAA', apiSecret: 'must-be-redacted' } });
    const recent = await audit.recent(5, 'dryrun.');
    assert.equal(recent.length, 1, 'audit row was not written (error was swallowed)');
    assert.ok(!JSON.stringify(recent).includes('must-be-redacted'), 'secret leaked into audit log');
    ok('audit record/recent, secret redacted', `(ip shown as ${recent[0].ip})`);

    // Arbitrage scanner: closed shadow records (what it saw, never trades).
    const t0 = Date.now();
    const shadow = { id: 'dry-sh1', symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', openedAt: t0 - 6000, lastSeenAt: t0 - 3000, closedAt: t0, lifetimeMs: 3000, scans: 2, netBpsAtOpen: 4.2, peakNetBps: 6.1, buyAskAtOpen: 99.95, sellBidAtOpen: 100.5, sizedQty: 5, sizedNotionalUsd: 500, expectedProfitUsd: 1.9, buyRttMs: 140, sellRttMs: 13 };
    await db.saveShadow(shadow);
    await db.saveShadow({ ...shadow, id: 'dry-sh2', closedAt: t0 - 1000, sizedQty: null, sizedNotionalUsd: null, expectedProfitUsd: null, buyRttMs: null, sellRttMs: null });
    await db.saveShadow(shadow); // the same id again: ignored, not an error, not a duplicate
    // The live table holds real scanner rows by now: look only at this rehearsal's own rows (ids start with "dry-").
    const loaded = (await db.loadShadow(t0 - 3_600_000, 5000)).filter((r) => r.id.startsWith('dry-sh'));
    assert.equal(loaded.length, 2, 'two shadow records (the repeat was ignored)');
    assert.equal(loaded[0].id, 'dry-sh1', 'newest closed first');
    assert.deepEqual(loaded[0], shadow, 'every field round-trips');
    assert.equal(loaded[1].sizedQty, null, 'a missing size stays null, not 0');
    assert.equal(loaded[1].buyRttMs, null, 'a missing delay stays null, not 0');
    assert.equal((await db.loadShadow(t0 + 1000, 10)).length, 0, 'the since-time filter works');
    ok('arb_shadow: save, ignore a repeat, load newest first, nulls and the time filter', `(${loaded.length} rows)`);

    // Auto-trader: every decision to trade (simulated or real), what it made, and the settings it shares with the scanner.
    // Other rows (real scanner and trader history) may already be in these tables: measure what this rehearsal adds.
    const pick = (s, mode) => s.rows.find((r) => r.mode === mode) || { trades: 0, wins: 0, profitUsd: 0, avgLatencyMs: null };
    const sumBefore = await db.tradeSummary(t0 - 3_600_000, 1);
    const statsBefore = await db.dataStats();
    const rowsOf = (s, table) => s.tables.find((x) => x.table === table).rows;
    const mine = (list) => list.filter((x) => x.id.startsWith('dry-tr'));
    const trade = { id: 'dry-tr1', mode: 'dry_run', at: t0 - 5000, symbol: 'XYZUSDT', buyExchange: 'kucoin', sellExchange: 'mexc', qty: 5, notionalUsd: 500, expectedNetBps: 12.5, expectedProfitUsd: 0.62, realizedProfitUsd: 0.62, status: 'simulated', latencyMs: null, buyOrderId: null, sellOrderId: null, note: null };
    await db.saveTrade(trade);
    await db.saveTrade({ ...trade, id: 'dry-tr2', mode: 'live', at: t0 - 4000, realizedProfitUsd: null, status: 'none', latencyMs: 210, buyOrderId: 'B1', sellOrderId: 'S1', note: 'nothing filled' });
    await db.saveTrade({ ...trade, id: 'dry-tr3', mode: 'live', at: t0 - 3000, realizedProfitUsd: -0.12, status: 'filled_both', latencyMs: 190, buyOrderId: 'B2', sellOrderId: 'S2' });
    await db.saveTrade({ ...trade, id: 'dry-tr3', mode: 'live', at: t0 - 3000, realizedProfitUsd: -0.2, status: 'exposed_dust', latencyMs: 195, buyOrderId: 'B2', sellOrderId: 'S2', note: 'a little left over' }); // the same id again: updated, not duplicated
    const trades = mine(await db.loadTrades(t0 - 3_600_000, 5000));
    assert.equal(trades.length, 3, 'three trades (the repeat updated one)');
    assert.equal(trades[0].id, 'dry-tr3', 'newest first');
    assert.equal(trades[0].status, 'exposed_dust', 'the repeat updated the status');
    assert.equal(trades[0].realizedProfitUsd, -0.2, 'and the result');
    assert.deepEqual(trades[2], trade, 'every field round-trips');
    assert.equal(trades[1].realizedProfitUsd, null, 'an unknown result stays null, not 0');
    assert.equal(mine(await db.loadTrades(t0 - 3_600_000, 5000, 'live')).length, 2, 'the mode filter works');
    assert.equal((await db.loadTrades(t0 + 1000, 10)).length, 0, 'the since-time filter works');
    ok('arb_bot_trades: save, update a repeat, load newest first, nulls, the mode and time filters', `(${trades.length} rows)`);

    const sum = await db.tradeSummary(t0 - 3_600_000, 1);
    const liveRow = pick(sum, 'live');
    const dryRow = pick(sum, 'dry_run');
    const liveBefore = pick(sumBefore, 'live');
    const dryBefore = pick(sumBefore, 'dry_run');
    assert.equal(liveRow.trades - liveBefore.trades, 2);
    assert.equal(liveRow.wins - liveBefore.wins, 0, 'a loss and an unknown result are not wins');
    assert.ok(Math.abs(liveRow.profitUsd - liveBefore.profitUsd - -0.2) < 1e-9, 'profit sums the known results');
    if (liveBefore.trades === 0) assert.equal(liveRow.avgLatencyMs, 202.5, 'average latency over the live trades');
    assert.equal(dryRow.trades - dryBefore.trades, 1);
    assert.equal(dryRow.wins - dryBefore.wins, 1);
    if (dryBefore.trades === 0) assert.equal(dryRow.avgLatencyMs, null, 'a dry run has no latency');
    assert.ok(sum.bySymbol.length >= 1);
    ok('tradeSummary: by mode and by symbol', JSON.stringify(sum.rows.map((r) => [r.mode, r.trades, r.wins])));

    const stats = await db.dataStats();
    const shTable = stats.tables.find((x) => x.table === 'arb_shadow');
    const trTable = stats.tables.find((x) => x.table === 'arb_bot_trades');
    assert.equal(shTable.rows, rowsOf(statsBefore, 'arb_shadow'), 'the shadow count did not change between the two reads');
    assert.equal(trTable.rows - rowsOf(statsBefore, 'arb_bot_trades'), 3, 'three trades were added');
    assert.ok(trTable.oldestAt <= t0 - 5000, 'the oldest trade is at most the oldest one added');
    assert.ok(trTable.newestAt >= t0 - 3000, 'the newest trade is at least the newest one added');
    assert.ok(trTable.bytes > 0, 'size is reported');
    ok('dataStats: rows, oldest, newest and size for both history tables', JSON.stringify(stats.tables.map((x) => [x.table, x.rows])));

    const ordersBefore = (await client.query('select count(*)::int n from arb_orders')).rows[0].n;
    const tradesBeforePrune = rowsOf(await db.dataStats(), 'arb_bot_trades');
    const olderTrades = (await db.loadTrades(0, 100000)).filter((x) => x.at < t0 - 4500).length;
    assert.equal(await db.pruneOlderThan('arb_bot_trades', t0 - 4500), olderTrades, 'every trade older than the cut was deleted, and the count matches');
    assert.equal(rowsOf(await db.dataStats(), 'arb_bot_trades'), tradesBeforePrune - olderTrades);
    assert.equal(mine(await db.loadTrades(t0 - 3_600_000, 5000)).length, 2, 'dry-tr1 went, dry-tr2 and dry-tr3 stayed');
    const shadowBeforePrune = rowsOf(await db.dataStats(), 'arb_shadow');
    assert.equal(await db.pruneOlderThan('arb_shadow', t0 + 10_000), shadowBeforePrune, 'every shadow row is older than the cut');
    assert.equal((await db.loadShadow(0, 100000)).filter((r) => r.id.startsWith('dry-sh')).length, 0, 'this rehearsal\'s shadow rows are gone');
    await assert.rejects(() => db.pruneOlderThan('arb_orders', t0 + 10_000), 'only the two history tables can be pruned');
    assert.equal((await client.query('select count(*)::int n from arb_orders')).rows[0].n, ordersBefore, 'orders are never touched by a prune');
    ok('pruneOlderThan: deletes only older rows from a history table, refuses any other table');

    const arbSettings = new ArbitrageSettingsService(db);
    await arbSettings.load();
    const feeBinanceBefore = arbSettings.get().scanner.feeBps.binance;
    const upd = await arbSettings.update({ trader: { minNetBps: 15, blockSymbols: ['pyrusdt'] }, scanner: { feeBps: { mexc: 4 } } });
    assert.equal(upd.trader.minNetBps, 15);
    assert.deepEqual(upd.trader.blockSymbols, ['PYRUSDT'], 'symbols are cleaned');
    assert.equal(upd.scanner.feeBps.mexc, 4);
    assert.equal(upd.scanner.feeBps.binance, feeBinanceBefore, 'a partial update keeps the other fees');
    await arbSettings.setMode('dry_run');
    const again = new ArbitrageSettingsService(db);
    await again.load();
    assert.equal(again.get().trader.minNetBps, 15, 'settings survive a restart (read back from arb_settings)');
    assert.equal(again.get().mode, 'dry_run', 'a dry run is remembered');
    await arbSettings.setMode('live');
    const afterLive = new ArbitrageSettingsService(db);
    await afterLive.load();
    assert.equal(afterLive.get().mode, 'off', 'live is never resumed after a restart');
    await assert.rejects(() => arbSettings.update({ trader: { maxNotionalUsd: -1 } }), SettingsValidationError);
    ok('arbitrage settings: partial update, stored jsonb, dry run kept and live dropped on restart, bad input refused');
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
  console.log('AFTER   ledger columns:', final.ledgerColumns.join(',') || '(none)', '| ledger indexes:', final.ledgerIndexes.join(',') || '(none)');
  console.log('AFTER   tables:', final.tables.join(','), '| arb_orders.notional_usd:', final.ordersHasNotional, '| arb_credentials.api_passphrase_enc:', final.credentialsHasPassphrase, '| arb_orders rows:', rows);
  assert.deepEqual(final, before, 'rollback did not restore the schema');
  assert.equal(rows, baseline.o, 'dry-run data persisted (the order count changed)');
  const rowsAfter = await (async () => {
    const c = new Client({ connectionString: process.env.DATABASE_URL });
    await c.connect();
    const r = (await c.query('select (select count(*)::int from arb_fills) f, (select count(*)::int from arb_pnl_reports) p')).rows[0];
    await c.end();
    return r;
  })();
  assert.equal(rowsAfter.f, baseline.f, 'dry-run data persisted (the fill count changed)');
  assert.equal(rowsAfter.p, baseline.p, 'dry-run data persisted (the pnl report count changed)');
  console.log(`\nPASS: ${steps.length} steps ran on the real code and real Postgres; nothing persisted.`);
})().catch((e) => { console.error('ERROR', e && e.stack ? e.stack : e); process.exit(1); });
