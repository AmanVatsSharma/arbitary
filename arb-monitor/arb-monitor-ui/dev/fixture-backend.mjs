#!/usr/bin/env node
/*
 * DEVELOPMENT-ONLY FIXTURE BACKEND. NOT A REAL EXCHANGE. NOT FOR DEPLOYMENT.
 *
 * Serves canned JSON so every UI state can be seen and screenshotted without API keys.
 * It never contacts Binance and never places anything: every "order" below is a string it invents.
 * Every response carries `x-fixture: true`. This file lives outside src/ and is never built or shipped.
 *
 *   node dev/fixture-backend.mjs                      (state: connected)
 *   FIXTURE_STATE=disconnected node dev/fixture-backend.mjs
 *   curl -X POST localhost:3997/__fixture/state -d '{"state":"disconnected"}'   (switch live)
 *
 * /api/stream/*, /api/latency/*, /api/analytics/*, /api/instruments*, /api/market/* and /api/scanner/* are piped to the real local backend (REAL_BACKEND, default
 * 127.0.0.1:3999) so market data on screen is live public data.
 *
 * The auto-trader (/api/trader/*) and data management (/api/data/*) are fake here: modes, trades, summary, table sizes, prune and a
 * CSV all live in this file, and nothing is ever sent. Live needs the words TRADE LIVE; FIXTURE_TRADER_READY=false makes live answer
 * 409 trader_not_ready (no exchange connected) so that refusal can be seen.
 *
 * Triggers (all values are fake):
 *   POST /api/trades/place   size >= 1      -> 422 order_limits_exceeded
 *                            size == 0.123  -> 502 exchange_unconfirmed
 *                            size == 0.321  -> 409 exchange_not_connected
 *   PUT  /api/settings/exchange  apiKey "withdraw" -> accepted, with a warning and withdrawalsEnabled shown (any key is accepted)
 *   GET  /api/settings/exchanges, GET|PUT|DELETE /api/settings/exchanges/:id (binance, okx, kucoin, mexc; OKX and KuCoin need a
 *        passphrase; every key is accepted, MEXC with a warning that its permissions cannot be checked; the other three are simple connected/disconnected toggles)
 *                                apiKey "bad"      -> 422 binance_rejected
 */
import http from 'node:http';

const PORT = Number(process.env.FIXTURE_PORT ?? 3997);
const REAL = { host: '127.0.0.1', port: Number(process.env.REAL_BACKEND_PORT ?? 3999) };

let state = process.env.FIXTURE_STATE === 'disconnected' ? 'disconnected' : 'connected';
let limits = { symbols: ['BTCUSDT', 'ETHUSDT'], maxOrderUsd: 250, maxDailyUsd: 1000, allowAnySymbol: true, maxSpreadBps: 50, minVolume24hUsd: 250000 };
let verifiedAt = new Date(Date.now() - 42 * 60_000).toISOString();
let nextOrder = 1001;

const now = Date.now();
const iso = (minsAgo) => new Date(now - minsAgo * 60_000).toISOString();

let openOrders = [
  { id: '88120411', symbol: 'BTCUSDT', side: 'buy', type: 'limit', size: 0.004, price: 58800, filledSize: 0, status: 'submitted', createdAt: iso(95) },
  { id: '88120977', symbol: 'ETHUSDT', side: 'sell', type: 'limit', size: 0.5, price: 2750.5, filledSize: 0.1, status: 'partially_filled', createdAt: iso(30) },
];

const fills = [
  { id: 'f3', orderId: '88119002', exchange: 'binance', side: 'buy', price: 60212.35, size: 0.002, fee: 0.00000200, feeAsset: 'BTC', symbol: 'BTCUSDT', timestamp: iso(180) },
  { id: 'f2', orderId: '88118740', exchange: 'binance', side: 'sell', price: 2711.8, size: 0.25, fee: 0.67795, feeAsset: 'USDT', symbol: 'ETHUSDT', timestamp: iso(420) },
  { id: 'f1', orderId: '88118311', exchange: 'binance', side: 'buy', price: 60001.0, size: 0.0015, fee: 0.0000015, feeAsset: 'BTC', symbol: 'BTCUSDT', timestamp: iso(1500) },
];

const myTrades = fills.map((f, i) => ({
  id: `t${i}`,
  orderId: f.orderId,
  price: f.price,
  qty: f.size,
  quoteQty: Math.round(f.price * f.size * 100) / 100,
  commission: f.fee,
  commissionAsset: f.feeAsset,
  side: f.side,
  time: f.timestamp,
}));

const portfolio = () => ({
  totalValue: 14831.62,
  totalUnrealizedPnl: 0,
  totalRealizedPnl: 0,
  totalPnl: 0,
  peakValue: 14831.62,
  drawdownFromPeak: 0,
  updatedAt: new Date().toISOString(),
  byExchange: [
    {
      exchange: 'binance',
      estimatedValue: 14831.62,
      updatedAt: new Date().toISOString(),
      unvaluedAssets: ['XYZ'],
      balances: {
        USDT: { asset: 'USDT', free: 6210.4, locked: 500, total: 6710.4, valueUsd: 6710.4 },
        BTC: { asset: 'BTC', free: 0.1204, locked: 0.004, total: 0.1244, valueUsd: 7501.12 },
        ETH: { asset: 'ETH', free: 0.2, locked: 0.4, total: 0.6, valueUsd: 1620.1 },
        BNB: { asset: 'BNB', free: 0.0000153, locked: 0, total: 0.0000153, valueUsd: 0.01 * 0.5 },
        XYZ: { asset: 'XYZ', free: 1250, locked: 0, total: 1250, valueUsd: null },
      },
    },
  ],
});

const VENUES = {
  binance: { label: 'Binance', passphrase: false },
  okx: { label: 'OKX', passphrase: true },
  kucoin: { label: 'KuCoin', passphrase: true },
  mexc: { label: 'MEXC', passphrase: false },
  bitget: { label: 'Bitget', passphrase: true },
};
const others = { okx: false, kucoin: false, mexc: false, bitget: false };
// A key typed as "withdraw" is accepted and shown as able to withdraw (the dashboard warns, never refuses).
const canWithdraw = { binance: false, okx: false, kucoin: false, mexc: false, bitget: false };

const status = () => ({
  exchange: 'binance',
  label: 'Binance',
  ordersEnabled: true,
  available: true,
  needsPassphrase: false,
  connected: state === 'connected',
  keyHint: state === 'connected' ? 'a1b2' : null,
  verifiedAt: state === 'connected' ? verifiedAt : null,
  permissions: state === 'connected' ? { spotTrading: true, withdrawalsEnabled: canWithdraw.binance, ipRestricted: true } : null,
  ready: { database: true, masterKey: true },
});

/** Status of any of the four exchanges. Binance follows the shared fixture state; the others are simple on/off. */
const statusFor = (ex) =>
  ex === 'binance'
    ? status()
    : {
        exchange: ex,
        label: VENUES[ex].label,
        connected: others[ex],
        keyHint: others[ex] ? 'c3d4' : null,
        verifiedAt: others[ex] ? verifiedAt : null,
        permissions: others[ex]
          ? { spotTrading: true, withdrawalsEnabled: canWithdraw[ex], withdrawalsUnknown: (ex === 'mexc' || ex === 'bitget') && !canWithdraw[ex], ipRestricted: ex !== 'mexc' }
          : null,
        ordersEnabled: true,
        available: true,
        needsPassphrase: VENUES[ex].passphrase,
        ready: { database: true, masterKey: true },
      };

const audit = () => [
  { id: 4, at: iso(42), ip: '203.0.113.x', action: 'settings.exchange.connect', outcome: 'ok', detail: { keyHint: 'a1b2' } },
  { id: 3, at: iso(300), ip: '203.0.113.x', action: 'settings.limits.update', outcome: 'ok', detail: {} },
  { id: 2, at: iso(310), ip: '198.51.100.x', action: 'settings.exchange.connect', outcome: 'rejected', detail: { code: 'withdrawals_enabled' } },
  { id: 1, at: iso(2880), ip: '203.0.113.x', action: 'settings.exchange.disconnect', outcome: 'ok', detail: {} },
];

const startOfUtcDay = () => new Date(new Date().toISOString().slice(0, 10) + 'T00:00:00.000Z').toISOString();

function send(res, code, body) {
  const json = JSON.stringify(body);
  res.writeHead(code, { 'content-type': 'application/json', 'x-fixture': 'true', 'cache-control': 'no-store' });
  res.end(json);
}
const fail = (res, code, errCode, message, violations) =>
  send(res, code, { statusCode: code, code: errCode, message, ...(violations ? { violations } : {}) });

async function readJson(req) {
  const chunks = [];
  for await (const c of req) chunks.push(c);
  const text = Buffer.concat(chunks).toString('utf8');
  try {
    return text ? JSON.parse(text) : {};
  } catch {
    return {};
  }
}

function pipeToReal(req, res) {
  const upstream = http.request(
    { ...REAL, method: req.method, path: req.url, headers: { ...req.headers, host: `${REAL.host}:${REAL.port}` } },
    (r) => {
      res.writeHead(r.statusCode ?? 502, { ...r.headers, 'x-fixture': 'true' });
      r.pipe(res);
    },
  );
  upstream.on('error', () => {
    // If the stream already started (the backend restarted mid-stream) there is no second response to send.
    if (res.headersSent) return void res.destroy();
    fail(res, 502, 'binance_unreachable', 'The real local backend is not running (market data unavailable).');
  });
  // The response closing means the browser went away. (`req` 'close' fires as soon as a GET body is
  // consumed, which would kill every stream immediately.)
  res.on('close', () => upstream.destroy());
  req.pipe(upstream);
}

// ---- Arbitrage auto-trader and data management (fake; the scanner itself is piped to the real backend) ----
const traderSettings = {
  scanner: { feeBps: { binance: 10, okx: 10, kucoin: 10, mexc: 5 }, minVolumeUsd: 250000, maxGrossBps: 300, maxSpreadBps: 50 },
  trader: { minNetBps: 8, minProfitUsd: 0.05, maxNotionalUsd: 100, maxTradesPerHour: 20, maxDailyLossUsd: 5, cooldownSec: 60, allowedExchanges: ['binance', 'okx', 'kucoin', 'mexc'], allowSymbols: [], blockSymbols: [] },
  mode: 'off',
};
const trader = { mode: 'off', armedSince: null, haltedReason: null, haltedAt: null, fixtureReady: process.env.FIXTURE_TRADER_READY !== 'false' };
const SYMS = ['GMTUSDT', 'XDPUSDT', 'NESUSDT', 'PYRUSDT', 'ACEUSDT'];
const EXS = ['binance', 'okx', 'kucoin', 'mexc', 'bitget'];
const fakeTrades = Array.from({ length: 24 }, (_, i) => {
  const live = i % 5 === 0;
  const notional = 40 + ((i * 17) % 60);
  const net = 9 + ((i * 7) % 22);
  const status = !live ? 'simulated' : i === 5 ? 'exposed_dust' : i === 10 ? 'none' : i === 15 ? 'error' : 'filled_both';
  const exp = Math.round(notional * net) / 10000;
  return {
    id: `fx-${i}`, mode: live ? 'live' : 'dry_run', at: Date.now() - i * 17 * 60_000, symbol: SYMS[i % SYMS.length],
    buyExchange: EXS[i % 4], sellExchange: EXS[(i + 1 + (i % 3)) % 4], qty: Math.round(notional * 100) / 100, notionalUsd: notional,
    expectedNetBps: net, expectedProfitUsd: exp,
    realizedProfitUsd: status === 'none' || status === 'error' ? null : live ? Math.round((exp - (i % 3 === 0 ? 0.03 : 0)) * 10000) / 10000 : exp,
    status, latencyMs: live ? 180 + i * 4 : null, buyOrderId: live ? `B${i}` : null, sellOrderId: live ? `S${i}` : null,
    note: status === 'exposed_dust' ? 'A few cents of the coin were left over.' : status === 'none' ? 'The gap closed before either order filled.' : status === 'error' ? 'KuCoin: the order was refused (insufficient balance).' : null,
  };
});
const traderState = () => ({
  mode: trader.mode, allowed: true, armedSince: trader.armedSince, haltedReason: trader.haltedReason, haltedAt: trader.haltedAt,
  settings: { ...traderSettings, mode: trader.mode },
  counters: { considered: trader.mode === 'off' ? 0 : 412, traded: trader.mode === 'off' ? 0 : 7, skipped: trader.mode === 'off' ? {} : { below_min_net: 301, below_min_profit: 58, cooldown: 24, gap_already_traded: 12, books_unavailable: 10 } },
  tradesLastHour: trader.mode === 'off' ? 0 : 3,
  readiness: EXS.map((e, i) => ({ exchange: e, enabled: trader.fixtureReady && i > 0, connected: trader.fixtureReady && i > 0, usdtFree: trader.fixtureReady && i > 0 ? [0, 412.5, 96.2, 150, 80][i] : null })),
  lastDecision: trader.mode === 'off' ? null : { at: Date.now() - 4000, symbol: 'GMTUSDT', action: 'skip', reason: 'below_min_net' },
});
const traderSummary = (hours) => {
  const rows = ['dry_run', 'live'].map((mode) => {
    const t = fakeTrades.filter((x) => x.mode === mode && x.at >= Date.now() - hours * 3_600_000);
    return { mode, trades: t.length, wins: t.filter((x) => (x.realizedProfitUsd ?? 0) > 0).length, profitUsd: t.reduce((a, x) => a + (x.realizedProfitUsd ?? 0), 0), feesAssumedUsd: null, avgLatencyMs: mode === 'live' ? 196 : null };
  });
  return { windowHours: hours, rows, bySymbol: [] };
};
const dataStats = () => ({
  tables: [
    { table: 'arb_shadow', label: 'Gaps the scanner saw', rows: 214, oldestAt: Date.now() - 6 * 86_400_000, newestAt: Date.now() - 60_000, bytes: 98_304 },
    { table: 'arb_bot_trades', label: 'Auto-trader trades', rows: fakeTrades.length, oldestAt: fakeTrades[fakeTrades.length - 1].at, newestAt: fakeTrades[0].at, bytes: 32_768 },
  ],
});

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://fixture');
  const path = url.pathname;
  const m = req.method;

  if (path.startsWith('/api/stream/') || path.startsWith('/api/latency/') || path.startsWith('/api/analytics/') || path.startsWith('/api/instruments') || path.startsWith('/api/market/') || path.startsWith('/api/scanner/')) return pipeToReal(req, res);

  if (path === '/__fixture/state' && m === 'POST') {
    const b = await readJson(req);
    state = b.state === 'disconnected' ? 'disconnected' : 'connected';
    return send(res, 200, { state });
  }

  if (path === '/api/settings/exchange') {
    if (m === 'GET') return send(res, 200, status());
    if (m === 'DELETE') {
      state = 'disconnected';
      return send(res, 200, status());
    }
    if (m === 'PUT') {
      const b = await readJson(req);
      if (b.apiKey === 'bad') return fail(res, 422, 'binance_rejected', 'Binance rejected the key: invalid API-key, IP, or permissions for action.');
      state = 'connected';
      canWithdraw.binance = b.apiKey === 'withdraw';
      verifiedAt = new Date().toISOString();
      return send(res, 200, { ...status(), warning: canWithdraw.binance ? 'This key can withdraw funds from Binance. It was accepted, but nothing here needs that permission: if you do not need it, remove it on the key.' : undefined });
    }
  }
  if (path === '/api/settings/exchanges' && m === 'GET') return send(res, 200, Object.keys(VENUES).map(statusFor));
  const em = path.match(/^\/api\/settings\/exchanges\/(binance|okx|kucoin|mexc|bitget)$/);
  if (em) {
    const ex = em[1];
    if (m === 'GET') return send(res, 200, statusFor(ex));
    if (m === 'DELETE') {
      if (ex === 'binance') state = 'disconnected';
      else others[ex] = false;
      return send(res, 200, statusFor(ex));
    }
    if (m === 'PUT') {
      const b = await readJson(req);
      if ('baseUrl' in b) return fail(res, 400, 'base_url_not_allowed', 'The exchange endpoint is fixed to mainnet and cannot be changed.');
      if (VENUES[ex].passphrase && !b.passphrase) return fail(res, 400, 'invalid_input', `${VENUES[ex].label} also needs the API passphrase you chose when you created the key.`);
      if (b.apiKey === 'bad') return fail(res, 422, 'key_rejected', `${VENUES[ex].label} rejected the key: invalid API-key, IP, or permissions for action.`);
      if (ex === 'binance') state = 'connected';
      else others[ex] = true;
      canWithdraw[ex] = b.apiKey === 'withdraw';
      verifiedAt = new Date().toISOString();
      const warn = canWithdraw[ex]
        ? `This key can withdraw funds from ${VENUES[ex].label}. It was accepted, but nothing here needs that permission: if you do not need it, remove it on the key.`
        : ex === 'mexc' || ex === 'bitget'
          ? `${VENUES[ex].label} does not show whether this key can withdraw funds, so it could not be checked.`
          : undefined;
      return send(res, 200, { ...statusFor(ex), ...(warn ? { warning: warn } : {}) });
    }
  }
  if (path === '/api/settings/limits') {
    if (m === 'GET') return send(res, 200, limits);
    if (m === 'PUT') {
      const b = await readJson(req);
      limits = {
        symbols: b.symbols, maxOrderUsd: b.maxOrderUsd, maxDailyUsd: b.maxDailyUsd,
        allowAnySymbol: b.allowAnySymbol === true, maxSpreadBps: b.maxSpreadBps ?? 50, minVolume24hUsd: b.minVolume24hUsd ?? 250000,
      };
      return send(res, 200, limits);
    }
  }
  if (path === '/api/settings/server-ip' && m === 'GET') return send(res, 200, { ipv4: '203.0.113.10', source: 'lookup', checkedAt: new Date().toISOString(), error: null });
  if (path === '/api/settings/usage' && m === 'GET') return send(res, 200, { spentTodayUsd: 125.5, windowStart: startOfUtcDay() });
  if (path === '/api/settings/audit' && m === 'GET') return send(res, 200, audit());

  if (path === '/api/portfolio/summary' && m === 'GET') {
    if (state !== 'connected') return send(res, 200, { totalValue: 0, totalUnrealizedPnl: 0, totalRealizedPnl: 0, totalPnl: 0, byExchange: [], peakValue: 0, drawdownFromPeak: 0, updatedAt: new Date().toISOString() });
    return send(res, 200, portfolio());
  }
  if (path === '/api/trades/orders' && m === 'GET') return send(res, 200, state === 'connected' ? openOrders : []);
  if (path === '/api/trades/fills' && m === 'GET') return send(res, 200, fills);
  if (path === '/api/trades/stats' && m === 'GET') return send(res, 200, { totalTrades: fills.length });
  if (path === '/api/execution/my-trades' && m === 'GET') return send(res, 200, state === 'connected' ? myTrades : []);

  if (path.startsWith('/api/trades/cancel/') && m === 'POST') {
    const id = decodeURIComponent(path.slice('/api/trades/cancel/'.length));
    openOrders = openOrders.filter((o) => o.id !== id);
    return send(res, 200, { id, status: 'cancelled' });
  }

  if ((path === '/api/trades/place' || path === '/api/execution/place') && m === 'POST') {
    const b = await readJson(req);
    const size = Number(b.size);
    if (state !== 'connected' || size === 0.321) return fail(res, 409, 'exchange_not_connected', 'Binance is not connected. Add your API keys in Settings.');
    if (size === 0.123) return fail(res, 502, 'exchange_unconfirmed', 'Binance did not confirm the order before the request timed out.');
    if (size >= 1) return fail(res, 422, 'order_limits_exceeded', 'Order blocked by your limits.', [`Order value $${(size * 60250).toFixed(2)} exceeds your per-order limit of $${limits.maxOrderUsd.toFixed(2)}`]);
    return send(res, 200, {
      id: `fx_${nextOrder++}`,
      exchange: 'binance',
      symbol: b.symbol,
      side: b.side,
      type: b.type,
      size,
      price: b.price,
      status: b.type === 'limit' ? 'submitted' : 'filled',
      requestedSize: size,
      filledSize: b.type === 'limit' ? 0 : size,
      avgFillPrice: b.type === 'limit' ? undefined : 60250.12,
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
      fills: [],
    });
  }

  if (path === '/api/trader/state' && m === 'GET') return send(res, 200, traderState());
  if (path === '/api/trader/settings' && m === 'PUT') {
    const b = await readJson(req);
    if (b.trader?.maxNotionalUsd !== undefined && !(b.trader.maxNotionalUsd > 0)) return fail(res, 400, 'invalid_settings', 'Most per trade must be above 0.');
    if (b.scanner) traderSettings.scanner = { ...traderSettings.scanner, ...b.scanner, feeBps: { ...traderSettings.scanner.feeBps, ...(b.scanner.feeBps ?? {}) } };
    if (b.trader) traderSettings.trader = { ...traderSettings.trader, ...b.trader };
    return send(res, 200, { ...traderSettings, mode: trader.mode });
  }
  if (path === '/api/trader/mode' && m === 'POST') {
    const b = await readJson(req);
    if (b.mode === 'live' && b.confirm !== 'TRADE LIVE') return send(res, 400, { statusCode: 400, code: 'confirmation_required', message: 'Type TRADE LIVE to switch live trading on.', confirm: 'TRADE LIVE' });
    if (b.mode === 'live' && !trader.fixtureReady) return fail(res, 409, 'trader_not_ready', 'Live trading needs at least two allowed exchanges that are enabled and connected.');
    if (!['off', 'dry_run', 'live'].includes(b.mode)) return fail(res, 400, 'invalid_input', 'Unknown mode.');
    trader.mode = b.mode;
    trader.armedSince = b.mode === 'off' ? null : Date.now();
    trader.haltedReason = null;
    trader.haltedAt = null;
    return send(res, 200, traderState());
  }
  if (path === '/api/trader/halt' && m === 'POST') {
    trader.mode = 'off';
    trader.armedSince = null;
    trader.haltedReason = 'Stopped by you.';
    trader.haltedAt = Date.now();
    return send(res, 200, traderState());
  }
  if (path === '/api/trader/trades' && m === 'GET') {
    const mode = url.searchParams.get('mode');
    const limit = Number(url.searchParams.get('limit') ?? 100);
    return send(res, 200, fakeTrades.filter((t) => !mode || t.mode === mode).slice(0, limit));
  }
  if (path === '/api/trader/summary' && m === 'GET') return send(res, 200, traderSummary(Number(url.searchParams.get('hours') ?? 24)));
  if (path === '/api/data/stats' && m === 'GET') return send(res, 200, dataStats());
  if (path === '/api/data/prune' && m === 'POST') {
    const b = await readJson(req);
    return send(res, 200, { table: b.table, olderThanDays: b.olderThanDays, deleted: b.table === 'arb_shadow' ? 31 : 0 });
  }
  if (path === '/api/data/export' && m === 'GET') {
    res.writeHead(200, { 'content-type': 'text/csv; charset=utf-8', 'content-disposition': 'attachment; filename="arb-fixture.csv"', 'x-fixture': 'true' });
    return res.end('time,symbol,profit\n2026-10-11T00:00:00Z,GMTUSDT,0.12\n');
  }

  fail(res, 404, 'not_found', `Fixture has no route for ${m} ${path}`);
});

server.listen(PORT, '127.0.0.1', () => {
  const line = '='.repeat(72);
  console.log(`\n${line}\n  FIXTURE BACKEND (development only). Fake data. Nothing here is real.\n  It never contacts Binance and never places an order.\n  http://127.0.0.1:${PORT}   state=${state}   market data from 127.0.0.1:${REAL.port}\n${line}\n`);
});
