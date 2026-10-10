import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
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
    `);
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
    }): Promise<void> {
        await this.query(
            `INSERT INTO arb_orders
         (id, exchange, symbol, side, type, size, price, status, requested_size, filled_size, avg_fill_price, notional_usd)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         filled_size = EXCLUDED.filled_size,
         avg_fill_price = EXCLUDED.avg_fill_price,
         notional_usd = COALESCE(EXCLUDED.notional_usd, arb_orders.notional_usd),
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

    /** Total notional accepted since `since` (failed orders excluded). Throws when the DB is down. */
    async dailyNotionalSince(since: Date): Promise<number> {
        const res = await this.queryStrict(
            `SELECT COALESCE(SUM(notional_usd), 0) AS total
         FROM arb_orders WHERE created_at >= $1 AND status <> 'failed'`,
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
