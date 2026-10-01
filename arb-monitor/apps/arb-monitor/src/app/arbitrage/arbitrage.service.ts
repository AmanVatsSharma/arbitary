/* ------------------------------------------------------------------ */
/* Arbitrage detector — scans cross-exchange price discrepancies.      */
/* ------------------------------------------------------------------ */

import { Injectable, OnModuleInit, OnModuleDestroy } from '@nestjs/common';
import type { ExchangeType, ArbOpportunity, ExchangeQuote, LatencySummary, OpportunityEvent, NetPctSample, RouteStat, QuotesPayload, FeedStatus } from '@arb/shared-types';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { ExchangeService } from '../exchange/exchange.service';

const TAKER_FEE = 0.001;
const MIN_NET_PROFIT_PCT = 0.02;
const POLL_INTERVAL_MS = 2_000;
const HISTORY_WINDOW_MS = 15 * 60_000;
const SYMBOL = 'BTCUSDT';

@Injectable()
export class ArbitrageService implements OnModuleInit, OnModuleDestroy {
  private readonly exchanges: ExchangeType[] = ['binance', 'okx', 'kucoin', 'mexc'];
  private latestQuotes = new Map<ExchangeType, ExchangeQuote>();
  private sessionEvents: OpportunityEvent[] = [];
  private routeStats = new Map<string, RouteStat>();
  private netHistory: NetPctSample[] = [];
  private ticker: NodeJS.Timeout | null = null;
  private readonly opportunities: ArbOpportunity[] = [];

  constructor(private readonly exchangeService: ExchangeService, private readonly eventEmitter: EventEmitter2) {}

  onModuleInit() {
    this.latestQuotes.clear();
    this.sessionEvents = [];
    this.netHistory = [];
    this.routeStats.clear();
    this.ticker = setInterval(() => this.tick(), POLL_INTERVAL_MS);
    setTimeout(() => this.tick(), 500);
  }

  onModuleDestroy() {
    if (this.ticker) clearInterval(this.ticker);
  }

  private async tick() {
    const quotes: ExchangeQuote[] = [];
    for (const ex of this.exchanges) {
      const ticker = await this.exchangeService.ticker(ex, SYMBOL);
      if (!ticker) continue;
      const q: ExchangeQuote = {
        exchange: ex,
        symbol: this.exchangeService.getExchangeMeta(ex).symbol,
        bid: ticker.bid,
        ask: ticker.ask,
        last: ticker.last,
        rttMs: this.exchangeService.getConnectionStatus(ex)?.lastPingMs ?? null,
        source: 'rest',
        receivedAt: Date.now(),
      };
      this.latestQuotes.set(ex, q);
      quotes.push(q);
    }
    if (quotes.length < 2) return;

    const opportunities = this.detect(quotes);
    for (const opp of opportunities) {
      this.eventEmitter.emit('arbitrage.detected', opp);
      const event: OpportunityEvent = {
        t: Date.now(),
        buyExchange: opp.buyExchange,
        sellExchange: opp.sellExchange,
        buyPrice: opp.buyPrice,
        sellPrice: opp.sellPrice,
        grossPct: opp.grossPct,
        netPct: opp.netPct,
      };
      this.sessionEvents.push(event);
      this.updateRouteStats(event);
    }
    const best = opportunities[0];
    if (best) this.netHistory.push({ t: Date.now(), v: best.netPct });
    const cutoff = Date.now() - HISTORY_WINDOW_MS;
    this.netHistory = this.netHistory.filter((s) => s.t >= cutoff);
    this.sessionEvents = this.sessionEvents.filter((e) => e.t >= cutoff);

    const payload: QuotesPayload = {
      serverTime: new Date().toISOString(),
      baseSymbol: 'BTC/USDT',
      quotes,
      opportunities,
      series: [...this.netHistory],
      events: [...this.sessionEvents],
      routeStats: Array.from(this.routeStats.values()),
    };
    this.opportunities.length = 0;
    this.opportunities.push(...opportunities);
    this.eventEmitter.emit('quotes.update', payload);
  }

  getOpportunities(): ArbOpportunity[] {
    return [...this.opportunities];
  }

  getFeedStatus(): FeedStatus {
    const live = this.exchanges.filter((ex) => this.exchangeService.getConnectionStatus(ex)?.connected);
    if (live.length === this.exchanges.length) return 'live';
    if (live.length > 0) return 'reconnecting';
    return 'down';
  }

  getFeedInfo() {
    const status = this.getFeedStatus();
    return {
      status,
      symbol: SYMBOL,
      connectedAt: status === 'live' ? new Date(Date.now() - 60_000).toISOString() : null,
      lastMessageAt: new Date().toISOString(),
      reconnectAttempts: status === 'live' ? 0 : this.exchanges.length,
      usingRestFallback: true,
    };
  }

  private detect(quotes: ExchangeQuote[]): ArbOpportunity[] {
    const opps: ArbOpportunity[] = [];
    for (let i = 0; i < quotes.length; i++) {
      for (let j = 0; j < quotes.length; j++) {
        if (i === j) continue;
        const buy = quotes[i];
        const sell = quotes[j];
        const buyAge = Date.now() - buy.receivedAt;
        const sellAge = Date.now() - sell.receivedAt;
        const worstLegAgeMs = Math.max(buyAge, sellAge);
        const grossDiff = sell.bid - buy.ask;
        const grossPct = (grossDiff / buy.ask) * 100;
        const netDiff = grossDiff * (1 - TAKER_FEE * 2);
        const netPct = (netDiff / buy.ask) * 100;
        if (netPct < MIN_NET_PROFIT_PCT) continue;
        opps.push({
          buyExchange: buy.exchange,
          sellExchange: sell.exchange,
          buyPrice: round2(buy.ask),
          sellPrice: round2(sell.bid),
          grossDiff: round4(grossDiff),
          grossPct: round4(grossPct),
          netDiff: round4(netDiff),
          netPct: round4(netPct),
          worstLegAgeMs,
        });
      }
    }
    return opps.sort((a, b) => b.netPct - a.netPct);
  }

  private updateRouteStats(event: OpportunityEvent) {
    const key = `${event.buyExchange}>${event.sellExchange}`;
    const existing = this.routeStats.get(key);
    if (existing) {
      existing.samples++;
      if (event.netPct > 0) existing.positiveSamples++;
      existing.maxNetPct = Math.max(existing.maxNetPct, event.netPct);
      existing.avgNetPct = (existing.avgNetPct * (existing.samples - 1) + event.netPct) / existing.samples;
    } else {
      this.routeStats.set(key, {
        buyExchange: event.buyExchange,
        sellExchange: event.sellExchange,
        samples: 1,
        positiveSamples: event.netPct > 0 ? 1 : 0,
        maxNetPct: event.netPct,
        avgNetPct: event.netPct,
      });
    }
  }
}

function round2(n: number): number { return Math.round(n * 100) / 100; }
function round4(n: number): number { return Math.round(n * 10_000) / 10_000; }
