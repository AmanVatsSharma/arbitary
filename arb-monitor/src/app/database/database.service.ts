import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import type { LedgerFillRow, LedgerOrderRow } from '../history/summary';
import { Pool, PoolClient } from 'pg';

/** Thrown by strict queries when Postgres is unavailable. Callers must fail closed. */
export class DatabaseUnavailableError extends Error {
    constructor() {
        super('Database unavailable');
        this.name = 'DatabaseUnavailableError';
    }
}

/**
 * PostgreSQL persistence layer for the arbitary project.
 *
 * - Connects via DATABASE_URL (or sensible localhost defaults).
 * - Auto-creates its own schema on boot (idempotent migrations).
 * - query() is best-effort (logs and returns null) for history/analytics.
 * - queryStrict() throws DatabaseUnavailableError: used wherever a missing database
 *   must stop the action (stored exchange keys, order limits, the daily total).
 *   Trading therefore needs a working database.
 *
 * Schema is namespaced to this project only (tables prefixed arb_).
 */
/** The two history tables the data page can inspect and prune: each with its time column (epoch ms). Fixed names, never user input. */
const HISTORY_TABLES = {
    arb_shadow: { column: 'closed_at', label: 'Gaps the scanner saw' },
    arb_bot_trades: { column: 'at', label: 'Auto-trader trades' },
} as const;

const STATUS_GROUPS: Record<'filled' | 'open' | 'cancelled' | 'failed' | 'unconfirmed', string[]> = {
    filled: ['filled'],
    open: ['pending', 'submitted', 'open', 'partially_filled'],
    cancelled: ['cancelled'],
    failed: ['failed'],
    unconfirmed: ['unknown'],
};

const LEDGER_COLUMNS =
    'id, exchange, symbol, side, type, size, price, status, filled_size, avg_fill_price, notional_usd, created_at, updated_at, exchange_order_id, reason, source, pair_id';

const numOrNull = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
const textOrNull = (v: unknown): string | null => (v === null || v === undefined ? null : String(v));

function toLedgerOrder(r: Record<string, unknown>): LedgerOrderRow {
    return {
        id: String(r.id),
        exchange: r.exchange as LedgerOrderRow['exchange'],
        symbol: textOrNull(r.symbol),
        side: r.side === 'sell' ? 'sell' : 'buy',
        type: r.type === 'limit' ? 'limit' : 'market',
        size: Number(r.size),
        price: numOrNull(r.price),
        status: r.status as LedgerOrderRow['status'],
        filledSize: Number(r.filled_size ?? 0),
        avgFillPrice: numOrNull(r.avg_fill_price),
        notionalUsd: numOrNull(r.notional_usd),
        createdAt: new Date(r.created_at as string).getTime(),
        updatedAt: new Date(r.updated_at as string).getTime(),
        exchangeOrderId: textOrNull(r.exchange_order_id),
        reason: textOrNull(r.reason),
        source: textOrNull(r.source),
        pairId: textOrNull(r.pair_id),
    };
}

@Injectable()
export class DatabaseService implements OnModuleInit, OnModuleDestroy {
    private readonly logger = new Logger(DatabaseService.name);
    private pool: Pool | null = null;
    private ready = false;

    async onModuleInit(): Promise<void> {
        const url =
            process.env.DATABASE_URL ??
            'postgres://arb_monitor:arb_monitor@localhost:5432/arb_monitor';

        try {
            this.pool = new Pool({
                connectionString: url,
                max: 5,
                idleTimeoutMillis: 30_000,
                connectionTimeoutMillis: 5_000,
            });
            await this.migrate();
            this.ready = true;
            this.logger.log('PostgreSQL connected — schema ready (arb_* tables)');
        } catch (err) {
            this.logger.warn(
                `PostgreSQL unavailable (${(err as Error).message}) — running in memory-only mode. ` +
                'Set DATABASE_URL to enable persistence.',
            );
            this.pool = null;
        }
    }

    async onModuleDestroy(): Promise<void> {
        await this.pool?.end().catch(() => undefined);
    }

    get isReady(): boolean {
        return this.ready && this.pool !== null;
    }

    /** Idempotent schema creation — safe to run on every boot. */
    private async migrate(): Promise<void> {
        if (!this.pool) return;
        await this.pool.query(`
      CREATE TABLE IF NOT EXISTS arb_orders (
        id            TEXT PRIMARY KEY,
        exchange      TEXT NOT NULL,
        symbol        TEXT,
        side          TEXT NOT NULL,
        type          TEXT NOT NULL DEFAULT 'market',
        size          NUMERIC NOT NULL,
        price         NUMERIC,
        status        TEXT NOT NULL DEFAULT 'pending',
        requested_size NUMERIC,
        filled_size   NUMERIC DEFAULT 0,
        avg_fill_price NUMERIC,
        created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
        updated_at    TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS arb_fills (
        id            TEXT PRIMARY KEY,
        order_id      TEXT NOT NULL,
        exchange      TEXT NOT NULL,
        symbol        TEXT,
        side          TEXT NOT NULL,
        price         NUMERIC NOT NULL,
        size          NUMERIC NOT NULL,
        fee           NUMERIC DEFAULT 0,
        fee_asset     TEXT,
        liquidity     TEXT DEFAULT 'taker',
        filled_at     TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS arb_pnl_reports (
        trade_id      TEXT PRIMARY KEY,
        pnl           NUMERIC NOT NULL,
        pnl_pct       NUMERIC NOT NULL,
        profitable     BOOLEAN NOT NULL,
        fee            NUMERIC NOT NULL DEFAULT 0,
        net_pnl        NUMERIC NOT NULL,
        classification TEXT,
        risk_adjusted_return NUMERIC DEFAULT 0,
        sharpe_ratio  NUMERIC DEFAULT 0,
        recorded_at   TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE INDEX IF NOT EXISTS arb_fills_order_idx  ON arb_fills (order_id);
      CREATE INDEX IF NOT EXISTS arb_fills_time_idx  ON arb_fills (filled_at DESC);
      CREATE INDEX IF NOT EXISTS arb_orders_time_idx  ON arb_orders (created_at DESC);

      ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS notional_usd NUMERIC;
      -- Order history: the exchange's own id (to cancel and to look an order up), why an order failed, where it came
      -- from (manual, pair, trader) and the pair it belongs to. All nullable: older rows simply have none.
      ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS exchange_order_id TEXT;
      ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS reason TEXT;
      ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS source TEXT;
      ALTER TABLE arb_orders ADD COLUMN IF NOT EXISTS pair_id TEXT;
      CREATE INDEX IF NOT EXISTS arb_orders_exchange_order_idx ON arb_orders (exchange, exchange_order_id);
      CREATE INDEX IF NOT EXISTS arb_orders_pair_idx ON arb_orders (pair_id);

      CREATE TABLE IF NOT EXISTS arb_credentials (
        exchange        TEXT PRIMARY KEY,
        api_key_enc     BYTEA NOT NULL,
        api_secret_enc  BYTEA NOT NULL,
        key_hint        TEXT  NOT NULL,
        master_key_id   TEXT  NOT NULL,
        permissions     JSONB NOT NULL,
        verified_at     TIMESTAMPTZ NOT NULL,
        updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      ALTER TABLE arb_credentials ADD COLUMN IF NOT EXISTS api_passphrase_enc BYTEA;

      CREATE TABLE IF NOT EXISTS arb_settings (
        key        TEXT PRIMARY KEY,
        value      JSONB NOT NULL,
        updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
      );

      CREATE TABLE IF NOT EXISTS arb_audit_log (
        id      BIGSERIAL PRIMARY KEY,
        at      TIMESTAMPTZ NOT NULL DEFAULT now(),
        ip      TEXT,
        action  TEXT NOT NULL,
        outcome TEXT NOT NULL,
        detail  JSONB
      );
      CREATE INDEX IF NOT EXISTS arb_audit_log_action_idx ON arb_audit_log (action, id DESC);

      CREATE TABLE IF NOT EXISTS arb_shadow (
        id                  TEXT PRIMARY KEY,
        symbol              TEXT NOT NULL,
        buy_exchange        TEXT NOT NULL,
        sell_exchange       TEXT NOT NULL,
        opened_at           BIGINT NOT NULL,
        last_seen_at        BIGINT NOT NULL,
        closed_at           BIGINT NOT NULL,
        lifetime_ms         BIGINT NOT NULL,
        scans               INTEGER NOT NULL,
        net_bps_open        NUMERIC NOT NULL,
        peak_net_bps        NUMERIC NOT NULL,
        buy_ask_open        NUMERIC NOT NULL,
        sell_bid_open       NUMERIC NOT NULL,
        sized_qty           NUMERIC,
        sized_notional_usd  NUMERIC,
        expected_profit_usd NUMERIC,
        buy_rtt_ms          INTEGER,
        sell_rtt_ms         INTEGER
      );
      CREATE INDEX IF NOT EXISTS arb_shadow_closed_idx ON arb_shadow (closed_at DESC);

      CREATE TABLE IF NOT EXISTS arb_bot_trades (
        id                  TEXT PRIMARY KEY,
        mode                TEXT NOT NULL,
        at                  BIGINT NOT NULL,
        symbol              TEXT NOT NULL,
        buy_exchange        TEXT NOT NULL,
        sell_exchange       TEXT NOT NULL,
        qty                 NUMERIC NOT NULL,
        notional_usd        NUMERIC NOT NULL,
        expected_net_bps    NUMERIC NOT NULL,
        expected_profit_usd NUMERIC NOT NULL,
        realized_profit_usd NUMERIC,
        status              TEXT NOT NULL,
        latency_ms          INTEGER,
        buy_order_id        TEXT,
        sell_order_id       TEXT,
        note                TEXT
      );
      CREATE INDEX IF NOT EXISTS arb_bot_trades_at_idx ON arb_bot_trades (at DESC);
    `);
    }

    /** One closed shadow record of the arbitrage scanner (a gap it saw, never a trade). History only: best-effort. */
    async saveShadow(r: import('@arb-monitor/shared-types').ShadowRecord): Promise<void> {
        await this.query(
            `INSERT INTO arb_shadow
         (id, symbol, buy_exchange, sell_exchange, opened_at, last_seen_at, closed_at, lifetime_ms, scans,
          net_bps_open, peak_net_bps, buy_ask_open, sell_bid_open, sized_qty, sized_notional_usd, expected_profit_usd,
          buy_rtt_ms, sell_rtt_ms)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       ON CONFLICT (id) DO NOTHING`,
            [
                r.id, r.symbol, r.buyExchange, r.sellExchange, r.openedAt, r.lastSeenAt, r.closedAt ?? r.lastSeenAt, r.lifetimeMs, r.scans,
                r.netBpsAtOpen, r.peakNetBps, r.buyAskAtOpen, r.sellBidAtOpen, r.sizedQty, r.sizedNotionalUsd, r.expectedProfitUsd,
                r.buyRttMs, r.sellRttMs,
            ],
        );
    }

    /** Closed shadow records since a time (epoch ms), newest first. Empty when the database is unavailable. */
    async loadShadow(sinceMs: number, limit: number): Promise<import('@arb-monitor/shared-types').ShadowRecord[]> {
        const res = await this.query(
            `SELECT id, symbol, buy_exchange, sell_exchange, opened_at, last_seen_at, closed_at, lifetime_ms, scans,
                net_bps_open, peak_net_bps, buy_ask_open, sell_bid_open, sized_qty, sized_notional_usd, expected_profit_usd,
                buy_rtt_ms, sell_rtt_ms
           FROM arb_shadow
          WHERE closed_at >= $1
          ORDER BY closed_at DESC
          LIMIT $2`,
            [sinceMs, limit],
        );
        const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
        return (res?.rows ?? []).map((row) => ({
            id: String(row.id),
            symbol: String(row.symbol),
            buyExchange: row.buy_exchange,
            sellExchange: row.sell_exchange,
            openedAt: Number(row.opened_at),
            lastSeenAt: Number(row.last_seen_at),
            closedAt: Number(row.closed_at),
            lifetimeMs: Number(row.lifetime_ms),
            scans: Number(row.scans),
            netBpsAtOpen: Number(row.net_bps_open),
            peakNetBps: Number(row.peak_net_bps),
            buyAskAtOpen: Number(row.buy_ask_open),
            sellBidAtOpen: Number(row.sell_bid_open),
            sizedQty: num(row.sized_qty),
            sizedNotionalUsd: num(row.sized_notional_usd),
            expectedProfitUsd: num(row.expected_profit_usd),
            buyRttMs: num(row.buy_rtt_ms),
            sellRttMs: num(row.sell_rtt_ms),
        }));
    }

    /** One decision of the arbitrage trader: simulated in a dry run, real when live. History only: best-effort. */
    async saveTrade(t: import('@arb-monitor/shared-types').TraderTrade): Promise<void> {
        await this.query(
            `INSERT INTO arb_bot_trades
         (id, mode, at, symbol, buy_exchange, sell_exchange, qty, notional_usd, expected_net_bps, expected_profit_usd,
          realized_profit_usd, status, latency_ms, buy_order_id, sell_order_id, note)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET
         realized_profit_usd = EXCLUDED.realized_profit_usd, status = EXCLUDED.status, latency_ms = EXCLUDED.latency_ms,
         buy_order_id = EXCLUDED.buy_order_id, sell_order_id = EXCLUDED.sell_order_id, note = EXCLUDED.note`,
            [
                t.id, t.mode, t.at, t.symbol, t.buyExchange, t.sellExchange, t.qty, t.notionalUsd, t.expectedNetBps, t.expectedProfitUsd,
                t.realizedProfitUsd, t.status, t.latencyMs, t.buyOrderId, t.sellOrderId, t.note,
            ],
        );
    }

    /** Trades since a time (epoch ms), newest first, optionally of one mode. Empty when the database is unavailable. */
    async loadTrades(sinceMs: number, limit: number, mode?: 'dry_run' | 'live'): Promise<import('@arb-monitor/shared-types').TraderTrade[]> {
        const res = await this.query(
            `SELECT id, mode, at, symbol, buy_exchange, sell_exchange, qty, notional_usd, expected_net_bps, expected_profit_usd,
                realized_profit_usd, status, latency_ms, buy_order_id, sell_order_id, note
           FROM arb_bot_trades
          WHERE at >= $1${mode ? ' AND mode = $3' : ''}
          ORDER BY at DESC
          LIMIT $2`,
            mode ? [sinceMs, limit, mode] : [sinceMs, limit],
        );
        const num = (v: unknown): number | null => (v === null || v === undefined ? null : Number(v));
        return (res?.rows ?? []).map((r) => ({
            id: String(r.id),
            mode: r.mode,
            at: Number(r.at),
            symbol: String(r.symbol),
            buyExchange: r.buy_exchange,
            sellExchange: r.sell_exchange,
            qty: Number(r.qty),
            notionalUsd: Number(r.notional_usd),
            expectedNetBps: Number(r.expected_net_bps),
            expectedProfitUsd: Number(r.expected_profit_usd),
            realizedProfitUsd: num(r.realized_profit_usd),
            status: r.status,
            latencyMs: num(r.latency_ms),
            buyOrderId: r.buy_order_id ?? null,
            sellOrderId: r.sell_order_id ?? null,
            note: r.note ?? null,
        }));
    }

    /** What the trader made since a time, by mode and by symbol. */
    async tradeSummary(sinceMs: number, windowHours: number): Promise<import('@arb-monitor/shared-types').TraderSummary> {
        const byMode = await this.query(
            `SELECT mode, COUNT(*)::int AS trades,
                COUNT(*) FILTER (WHERE COALESCE(realized_profit_usd, 0) > 0)::int AS wins,
                COALESCE(SUM(realized_profit_usd), 0) AS profit, AVG(latency_ms) AS avg_latency
           FROM arb_bot_trades WHERE at >= $1 GROUP BY mode ORDER BY mode`,
            [sinceMs],
        );
        const bySymbol = await this.query(
            `SELECT symbol, mode, COUNT(*)::int AS trades, COALESCE(SUM(realized_profit_usd), 0) AS profit
           FROM arb_bot_trades WHERE at >= $1 GROUP BY symbol, mode ORDER BY profit DESC LIMIT 10`,
            [sinceMs],
        );
        return {
            windowHours,
            rows: (byMode?.rows ?? []).map((r) => ({
                mode: r.mode,
                trades: Number(r.trades),
                wins: Number(r.wins),
                profitUsd: Number(r.profit),
                feesAssumedUsd: null,
                avgLatencyMs: r.avg_latency === null || r.avg_latency === undefined ? null : Number(r.avg_latency),
            })),
            bySymbol: (bySymbol?.rows ?? []).map((r) => ({ symbol: String(r.symbol), mode: r.mode, trades: Number(r.trades), profitUsd: Number(r.profit) })),
        };
    }

    /** Rows, age and size of the two history tables, for the data page. */
    async dataStats(): Promise<import('@arb-monitor/shared-types').DataStats> {
        const tables: import('@arb-monitor/shared-types').DataTableStats[] = [];
        for (const [table, meta] of Object.entries(HISTORY_TABLES)) {
            const res = await this.query(
                `SELECT COUNT(*)::int AS n, MIN(${meta.column}) AS oldest, MAX(${meta.column}) AS newest, pg_total_relation_size('${table}') AS bytes FROM ${table}`,
            );
            const row = res?.rows[0];
            tables.push({
                table,
                label: meta.label,
                rows: row ? Number(row.n) : 0,
                oldestAt: row && row.oldest !== null && row.oldest !== undefined ? Number(row.oldest) : null,
                newestAt: row && row.newest !== null && row.newest !== undefined ? Number(row.newest) : null,
                bytes: row && row.bytes !== null && row.bytes !== undefined ? Number(row.bytes) : null,
            });
        }
        return { tables };
    }

    /** Deletes history older than a time (epoch ms) from one of the two history tables; returns how many rows went. */
    async pruneOlderThan(table: keyof typeof HISTORY_TABLES, beforeMs: number): Promise<number> {
        const meta = HISTORY_TABLES[table];
        if (!meta) throw new Error(`${String(table)} is not a history table`);
        const res = await this.queryStrict(`DELETE FROM ${table} WHERE ${meta.column} < $1`, [beforeMs]);
        return res.rowCount ?? 0;
    }

    /** Like query(), but throws instead of swallowing: use where a missing DB must stop the action. */
    async queryStrict(
        text: string,
        params: unknown[] = [],
    ): Promise<import('pg').QueryResult> {
        if (!this.pool || !this.ready) throw new DatabaseUnavailableError();
        return this.pool.query(text, params as never[]);
    }

    /** Run a query if the DB is available; silently no-op otherwise. */
    async query(
        text: string,
        params: unknown[] = [],
    ): Promise<import('pg').QueryResult | null> {
        if (!this.pool) return null;
        try {
            return await this.pool.query(text, params as never[]);
        } catch (err) {
            this.logger.warn(`Query failed: ${(err as Error).message}`);
            return null;
        }
    }

    /** Get a dedicated client for transactions. */
    async getClient(): Promise<PoolClient | null> {
        if (!this.pool) return null;
        try {
            return await this.pool.connect();
        } catch {
            return null;
        }
    }

    // ------------------------------------------------------------------ //
    // Domain-specific persistence helpers                                //
    // ------------------------------------------------------------------ //

    async saveOrder(order: {
        id: string;
        exchange: string;
        symbol?: string;
        side: string;
        type?: string;
        size: number;
        price?: number;
        status: string;
        requestedSize?: number;
        filledSize?: number;
        avgFillPrice?: number;
        /** USD value of the order, used by the daily limit. */
        notionalUsd?: number;
        /** The exchange's own id for the order. */
        exchangeOrderId?: string;
        /** Why it failed or was not confirmed. */
        reason?: string;
        /** manual (the order ticket), pair (the two-leg ticket) or trader (the auto-trader). */
        source?: string;
        /** The pair the order is a leg of, when it is one. */
        pairId?: string;
    }): Promise<void> {
        await this.query(
            `INSERT INTO arb_orders
         (id, exchange, symbol, side, type, size, price, status, requested_size, filled_size, avg_fill_price, notional_usd,
          exchange_order_id, reason, source, pair_id)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         filled_size = EXCLUDED.filled_size,
         avg_fill_price = EXCLUDED.avg_fill_price,
         notional_usd = COALESCE(EXCLUDED.notional_usd, arb_orders.notional_usd),
         exchange_order_id = COALESCE(EXCLUDED.exchange_order_id, arb_orders.exchange_order_id),
         reason = COALESCE(EXCLUDED.reason, arb_orders.reason),
         source = COALESCE(EXCLUDED.source, arb_orders.source),
         pair_id = COALESCE(EXCLUDED.pair_id, arb_orders.pair_id),
         updated_at = now()`,
            [
                order.id,
                order.exchange,
                order.symbol ?? null,
                order.side,
                order.type ?? 'market',
                order.size,
                order.price ?? null,
                order.status,
                order.requestedSize ?? order.size,
                order.filledSize ?? 0,
                order.avgFillPrice ?? null,
                order.notionalUsd ?? null,
                order.exchangeOrderId ?? null,
                order.reason ?? null,
                order.source ?? null,
                order.pairId ?? null,
            ],
        );
    }

    async saveFill(fill: {
        id: string;
        orderId: string;
        exchange: string;
        symbol?: string;
        side: string;
        price: number;
        size: number;
        fee?: number;
        feeAsset?: string;
    }): Promise<void> {
        await this.query(
            `INSERT INTO arb_fills
         (id, order_id, exchange, symbol, side, price, size, fee, fee_asset)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (id) DO NOTHING`,
            [
                fill.id,
                fill.orderId,
                fill.exchange,
                fill.symbol ?? null,
                fill.side,
                fill.price,
                fill.size,
                fill.fee ?? 0,
                fill.feeAsset ?? null,
            ],
        );
    }

    async savePnlReport(report: {
        tradeId: string;
        pnl: number;
        pnlPct: number;
        profitable: boolean;
        fee: number;
        netPnl: number;
        classification?: string;
        riskAdjustedReturn?: number;
        sharpeRatio?: number;
    }): Promise<void> {
        await this.query(
            `INSERT INTO arb_pnl_reports
         (trade_id, pnl, pnl_pct, profitable, fee, net_pnl, classification, risk_adjusted_return, sharpe_ratio)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)
       ON CONFLICT (trade_id) DO NOTHING`,
            [
                report.tradeId,
                report.pnl,
                report.pnlPct,
                report.profitable,
                report.fee,
                report.netPnl,
                report.classification ?? null,
                report.riskAdjustedReturn ?? 0,
                report.sharpeRatio ?? 0,
            ],
        );
    }

    /** Load persisted fills (newest first) — used to restore history on boot. */
    async loadFills(limit = 200): Promise<unknown[]> {
        const res = await this.query(
            `SELECT id, order_id AS "orderId", exchange, symbol, side, price, size, fee,
              fee_asset AS "feeAsset", filled_at AS "filledAt"
       FROM arb_fills ORDER BY filled_at DESC LIMIT $1`,
            [limit],
        );
        return res?.rows ?? [];
    }

    /** Load persisted PnL reports (oldest first) — restores session history. */
    async loadPnlReports(limit = 500): Promise<unknown[]> {
        const res = await this.query(
            `SELECT trade_id AS "tradeId", pnl, pnl_pct AS "pnlPct", profitable, fee,
              net_pnl AS "netPnl", classification, risk_adjusted_return AS "riskAdjustedReturn",
              sharpe_ratio AS "sharpeRatio", recorded_at AS "timestamp"
       FROM arb_pnl_reports ORDER BY recorded_at ASC LIMIT $1`,
            [limit],
        );
        return res?.rows ?? [];
    }

    /**
     * Total notional accepted since `since`. Failed orders are excluded, and so are orders that were cancelled without
     * filling (they used none of the limit); an order that is open, unconfirmed or partly filled still counts in full.
     * Throws when the DB is down.
     */
    async dailyNotionalSince(since: Date): Promise<number> {
        const res = await this.queryStrict(
            `SELECT COALESCE(SUM(notional_usd), 0) AS total
         FROM arb_orders
        WHERE created_at >= $1 AND status <> 'failed'
          AND NOT (status = 'cancelled' AND COALESCE(filled_size, 0) = 0)`,
            [since],
        );
        return Number(res.rows[0]?.total ?? 0);
    }

    /**
     * The markets (for example ETHUSDT) of this exchange in which this app has an order that may still be open,
     * placed within the last `days` days. Used to know which markets to ask the exchange about. Best-effort:
     * an unavailable database gives an empty list, and the caller still lists the default market.
     */
    async openOrderSymbols(exchange: string, days = 7): Promise<string[]> {
        const res = await this.query(
            `SELECT DISTINCT symbol FROM arb_orders
              WHERE exchange = $1 AND symbol IS NOT NULL
                AND created_at >= now() - ($2 || ' days')::interval
                AND status IN ('pending','submitted','open','partially_filled','unknown')
              LIMIT 20`,
            [exchange, String(days)],
        );
        return (res?.rows ?? []).map((r) => String(r.symbol));
    }

    // ------------------------------------------------------------------ //
    // Order history (the ledger as the history page reads it)            //
    // ------------------------------------------------------------------ //

    /** One page of orders in a time range, newest first, and how many orders match in all. Throws when the DB is down. */
    async queryLedgerOrders(q: {
        fromMs: number;
        toMs: number;
        exchange?: string;
        statusGroup?: 'filled' | 'open' | 'cancelled' | 'failed' | 'unconfirmed' | 'all';
        side?: 'buy' | 'sell';
        symbol?: string;
        source?: string;
        limit: number;
        offset: number;
    }): Promise<{ rows: LedgerOrderRow[]; total: number }> {
        const params: unknown[] = [new Date(q.fromMs), new Date(q.toMs)];
        const where = ['created_at >= $1 AND created_at < $2'];
        const add = (sql: string, value: unknown) => {
            params.push(value);
            where.push(sql.replace('?', `$${params.length}`));
        };
        if (q.exchange) add('exchange = ?', q.exchange);
        if (q.side) add('side = ?', q.side);
        if (q.source) add('source = ?', q.source);
        if (q.symbol) add("symbol ILIKE '%' || ? || '%'", q.symbol);
        if (q.statusGroup && q.statusGroup !== 'all') add('status = ANY(?)', STATUS_GROUPS[q.statusGroup]);
        const clause = where.join(' AND ');
        const count = await this.queryStrict(`SELECT COUNT(*)::int AS n FROM arb_orders WHERE ${clause}`, params);
        const page = await this.queryStrict(
            `SELECT ${LEDGER_COLUMNS} FROM arb_orders WHERE ${clause} ORDER BY created_at DESC, id DESC LIMIT $${params.length + 1} OFFSET $${params.length + 2}`,
            [...params, q.limit, q.offset],
        );
        return { rows: page.rows.map(toLedgerOrder), total: Number(count.rows[0]?.n ?? 0) };
    }

    /** Every order of every pair that has an order in the range (a closing order may come later). Throws when the DB is down. */
    async queryPairOrders(fromMs: number, toMs: number): Promise<LedgerOrderRow[]> {
        const res = await this.queryStrict(
            `SELECT ${LEDGER_COLUMNS} FROM arb_orders
              WHERE pair_id IN (SELECT pair_id FROM arb_orders WHERE pair_id IS NOT NULL AND created_at >= $1 AND created_at < $2)
              ORDER BY created_at ASC, id ASC`,
            [new Date(fromMs), new Date(toMs)],
        );
        return res.rows.map(toLedgerOrder);
    }

    /** The fills of the given orders. Empty (and no query) for no ids, and empty when the DB is unavailable. */
    async loadLedgerFills(orderIds: string[]): Promise<LedgerFillRow[]> {
        if (orderIds.length === 0) return [];
        const res = await this.query(
            `SELECT id, order_id, filled_at, price, size, fee, fee_asset FROM arb_fills WHERE order_id = ANY($1) ORDER BY filled_at ASC`,
            [orderIds],
        );
        return (res?.rows ?? []).map((r) => ({
            id: String(r.id),
            orderId: String(r.order_id),
            filledAt: new Date(r.filled_at).getTime(),
            price: Number(r.price),
            size: Number(r.size),
            fee: Number(r.fee ?? 0),
            feeAsset: r.fee_asset === null || r.fee_asset === undefined ? null : String(r.fee_asset),
        }));
    }

    /** Orders placed since `sinceMs` that may still be working or were never confirmed, newest first. Empty when the DB is unavailable. */
    async openLedgerOrders(sinceMs: number, limit: number): Promise<LedgerOrderRow[]> {
        const res = await this.query(
            `SELECT ${LEDGER_COLUMNS} FROM arb_orders
              WHERE created_at >= $1 AND status IN ('pending','submitted','open','partially_filled','unknown')
              ORDER BY created_at DESC LIMIT $2`,
            [new Date(sinceMs), limit],
        );
        return (res?.rows ?? []).map(toLedgerOrder);
    }

    /** Records what the exchange says about an order now. Does nothing when the DB is unavailable. */
    async updateLedgerOrder(id: string, u: { status: string; filledSize: number; avgFillPrice?: number }): Promise<void> {
        await this.query(
            `UPDATE arb_orders SET status = $2, filled_size = $3, avg_fill_price = COALESCE($4, avg_fill_price), updated_at = now() WHERE id = $1`,
            [id, u.status, u.filledSize, u.avgFillPrice ?? null],
        );
    }

    /** Marks a still-open order cancelled, found by the exchange's own id; returns how many rows changed (0 when unknown or the DB is unavailable). */
    async markOrderCancelled(exchange: string, exchangeOrderId: string): Promise<number> {
        const res = await this.query(
            `UPDATE arb_orders SET status = 'cancelled', updated_at = now()
              WHERE exchange = $1 AND exchange_order_id = $2 AND status IN ('pending','submitted','open','partially_filled','unknown')`,
            [exchange, exchangeOrderId],
        );
        return res?.rowCount ?? 0;
    }

    /** Honest order counts straight from the ledger. */
    async orderStatusCounts(): Promise<{
        placed: number; filled: number; cancelled: number; failed: number; firstAt: string | null;
    }> {
        const res = await this.query(
            `SELECT COUNT(*) FILTER (WHERE status <> 'failed')::int AS placed,
              COUNT(*) FILTER (WHERE status = 'filled')::int AS filled,
              COUNT(*) FILTER (WHERE status = 'cancelled')::int AS cancelled,
              COUNT(*) FILTER (WHERE status = 'failed')::int AS failed,
              MIN(created_at) AS first_at
       FROM arb_orders`,
        );
        const r = res?.rows[0];
        return {
            placed: Number(r?.placed ?? 0),
            filled: Number(r?.filled ?? 0),
            cancelled: Number(r?.cancelled ?? 0),
            failed: Number(r?.failed ?? 0),
            firstAt: r?.first_at ? new Date(r.first_at).toISOString() : null,
        };
    }
}
