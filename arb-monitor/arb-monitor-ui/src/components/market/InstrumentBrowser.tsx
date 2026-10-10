'use client';

import Link from 'next/link';
import { useMemo, useState } from 'react';
import type { ExchangeType } from '@arb-monitor/shared-types';
import { useDebounced } from '../../hooks/useDebounced';
import { useFavourites } from '../../hooks/useFavourites';
import { useInstruments } from '../../hooks/useInstruments';
import { describeError } from '../../lib/error-messages';
import { EXCHANGE_ORDER, exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole } from '../../lib/format';
import { fmtBps, fmtInstrumentPrice } from '../../lib/instruments';
import { buildTradeHref } from '../../lib/trade-params';
import { favouriteKey, isFavourite, sortFavouritesFirst } from '../../lib/watchlist';
import { EmptyState, Field, InlineAlert, Input, Panel, SegmentedControl, Skeleton } from '../ui';
import { CandlestickChart, Search, Star } from '../ui/icons';
import table from '../ui/table.module.css';
import symbols from '../symbols/symbols.module.css';
import styles from './market.module.css';

const mid = (bid: number | null, ask: number | null): number | null => (bid !== null && ask !== null ? (bid + ask) / 2 : null);

/**
 * Every USDT pair an exchange lists, with its price, spread and 24h volume, searchable. Public market data, so it
 * works before any key is connected; each row opens the trading terminal on that pair.
 */
export function InstrumentBrowser() {
  const [exchange, setExchange] = useState<ExchangeType>('binance');
  const [query, setQuery] = useState('');
  const settled = useDebounced(query, 250);
  const { favourites, toggle } = useFavourites();
  const result = useInstruments(exchange, settled, 100);

  const rows = useMemo(
    () => sortFavouritesFirst(result.data?.items ?? [], favourites, (i) => favouriteKey(i.exchange, i.symbol)),
    [result.data, favourites],
  );
  const total = result.data?.total ?? 0;

  return (
    <Panel
      title="All instruments"
      actions={
        <SegmentedControl
          ariaLabel="Exchange"
          value={exchange}
          onChange={(e) => {
            setExchange(e);
            setQuery('');
          }}
          options={EXCHANGE_ORDER.map((e) => ({ value: e, label: exchangeLabel(e) }))}
        />
      }
      flush
    >
      <div className={styles.browserSearch}>
        <Field label="Search" htmlFor="instrument-search" hint="A coin name or symbol, for example ETH, SOL or DOGE.">
          <div className={styles.searchRow}>
            <Search size={14} aria-hidden />
            <Input
              id="instrument-search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              autoComplete="off"
              spellCheck={false}
              placeholder={`Search ${exchangeLabel(exchange)} pairs`}
            />
          </div>
        </Field>
      </div>

      {!result.data && result.loading ? (
        <div className={styles.browserPad} aria-busy="true">
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton height={14} width="70%" />
        </div>
      ) : !result.data && result.error ? (
        <div className={styles.browserPad}>
          <InlineAlert severity="error" title={describeError(result.error).title} detail={describeError(result.error).detail} />
        </div>
      ) : result.data && rows.length === 0 ? (
        <EmptyState
          icon={CandlestickChart}
          title={settled === '' ? `No ${exchangeLabel(exchange)} symbols yet` : `No match for "${settled}"`}
          detail={
            settled === ''
              ? 'The symbol list loads from the exchange when the server starts. If this stays empty, the exchange could not be reached from the server.'
              : `${exchangeLabel(exchange)} has no USDT pair matching that search.`
          }
        />
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <th scope="col">
                  <span className="sr-only">Favourite</span>
                </th>
                <th scope="col">Symbol</th>
                <th scope="col" className={table.n}>
                  Price
                </th>
                <th scope="col" className={table.n}>
                  Spread
                </th>
                <th scope="col" className={table.n}>
                  24h volume
                </th>
                <th scope="col">
                  <span className="sr-only">Open</span>
                </th>
              </tr>
            </thead>
            <tbody>
              {rows.map((i) => {
                const starred = isFavourite(favourites, favouriteKey(i.exchange, i.symbol));
                return (
                  <tr key={i.symbol}>
                    <td>
                      <button
                        type="button"
                        className={`${symbols.star} ${starred ? symbols.starOn : ''}`}
                        aria-pressed={starred}
                        aria-label={starred ? `Remove ${i.symbol} from favourites` : `Add ${i.symbol} to favourites`}
                        onClick={() => toggle(i.exchange, i.symbol)}
                      >
                        <Star size={14} aria-hidden fill={starred ? 'currentColor' : 'none'} />
                      </button>
                    </td>
                    <td>
                      <strong>{i.symbol}</strong>
                    </td>
                    <td className={`${table.n} num`}>{fmtInstrumentPrice(mid(i.bid, i.ask))}</td>
                    <td className={`${table.n} num`}>{fmtBps(i.spreadBps)}</td>
                    <td className={`${table.n} num`}>{i.volume24hUsd !== null ? fmtMoneyWhole(i.volume24hUsd) : '-'}</td>
                    <td>
                      <Link href={buildTradeHref(i.exchange, i.symbol)} className={styles.openLink} aria-label={`Open ${i.symbol} on ${exchangeLabel(i.exchange)} in the trading terminal`}>
                        Chart and trade
                      </Link>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}

      {result.data && rows.length > 0 && (
        <p className={styles.browserFoot} aria-live="polite">
          {`Showing ${rows.length} of ${total} ${exchangeLabel(exchange)} pairs, by 24h volume. ${total > rows.length ? 'Search to find others.' : ''}`}
        </p>
      )}
    </Panel>
  );
}
