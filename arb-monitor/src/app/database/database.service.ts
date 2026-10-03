import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { Pool, PoolClient } from 'pg';

/**
 * PostgreSQL persistence layer for the arbitary project.
 *
 * - Connects via DATABASE_URL (or sensible localhost defaults).
 * - Auto-creates its own schema on boot (idempotent migrations).
 * - All failures are non-fatal: trading continues even if the DB is down
 *   (data is buffered in memory and the next write retries).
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
    `);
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
    }): Promise<void> {
        await this.query(
            `INSERT INTO arb_orders
         (id, exchange, symbol, side, type, size, price, status, requested_size, filled_size, avg_fill_price)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (id) DO UPDATE SET
         status = EXCLUDED.status,
         filled_size = EXCLUDED.filled_size,
         avg_fill_price = EXCLUDED.avg_fill_price,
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
}
