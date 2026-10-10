'use client';

import { useId, useMemo, useState } from 'react';
import type { ExchangeType, InstrumentInfo } from '@arb-monitor/shared-types';
import { useDebounced } from '../../hooks/useDebounced';
import { useFavourites } from '../../hooks/useFavourites';
import { useInstruments } from '../../hooks/useInstruments';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole } from '../../lib/format';
import { fmtInstrumentPrice, isUsdtSymbol } from '../../lib/instruments';
import { favouriteKey, favouritesFor, isFavourite, sortFavouritesFirst } from '../../lib/watchlist';
import { Field, Input } from '../ui';
import { Star } from '../ui/icons';
import styles from './symbols.module.css';

const mid = (i: InstrumentInfo): number | null => (i.bid !== null && i.ask !== null ? (i.bid + i.ask) / 2 : null);

export interface SymbolPickerProps {
  exchange: ExchangeType;
  /** The chosen symbol, for example ETHUSDT. */
  value: string;
  onChange: (symbol: string) => void;
  /** Gives the input its id, so the label is tied to it. */
  id: string;
  label?: string;
  hint?: string;
}

/**
 * Search every USDT pair an exchange lists and pick one. Type to filter (symbol or coin name), arrow keys and Enter
 * to choose, the star keeps a pair as a favourite. The list is public market data, ranked by 24h volume.
 */
export function SymbolPicker({ exchange, value, onChange, id, label = 'Symbol', hint }: SymbolPickerProps) {
  const listId = useId();
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const settled = useDebounced(query, 200);
  const { favourites, toggle } = useFavourites();

  const result = useInstruments(exchange, settled, 50, open);
  const items = useMemo(
    () => sortFavouritesFirst(result.data?.items ?? [], favourites, (i) => favouriteKey(i.exchange, i.symbol)),
    [result.data, favourites],
  );
  const chips = query === '' ? favouritesFor(favourites, exchange) : [];

  function pick(symbol: string) {
    onChange(symbol);
    setOpen(false);
    setQuery('');
  }

  function onKeyDown(e: React.KeyboardEvent<HTMLInputElement>) {
    if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
      e.preventDefault();
      if (!open) return setOpen(true);
      if (items.length === 0) return;
      setActive((a) => (e.key === 'ArrowDown' ? Math.min(a + 1, items.length - 1) : Math.max(a - 1, 0)));
    } else if (e.key === 'Enter' && open) {
      e.preventDefault();
      const typed = query.trim().toUpperCase();
      if (items[active]) pick(items[active].symbol);
      else if (isUsdtSymbol(typed)) pick(typed);
    } else if (e.key === 'Escape' && open) {
      e.preventDefault();
      setOpen(false);
      setQuery('');
    }
  }

  const total = result.data?.total ?? 0;
  const activeId = open && items[active] ? `${listId}-${active}` : undefined;

  return (
    <Field label={label} htmlFor={id} hint={hint}>
      <div className={styles.wrap}>
        <Input
          id={id}
          role="combobox"
          aria-expanded={open}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={activeId}
          autoComplete="off"
          spellCheck={false}
          placeholder="Search a coin, for example ETH"
          value={open ? query : value}
          onFocus={(e) => {
            setOpen(true);
            setQuery('');
            setActive(0);
            e.currentTarget.select();
          }}
          onBlur={() => {
            setOpen(false);
            setQuery('');
          }}
          onChange={(e) => {
            setQuery(e.target.value);
            setActive(0);
          }}
          onKeyDown={onKeyDown}
        />
        {open && (
          <div className={styles.pop}>
            {chips.length > 0 && (
              <div className={styles.chips}>
                <span className={styles.chipsLabel}>Favourites</span>
                {chips.map((s) => (
                  <button key={s} type="button" className={styles.chip} onMouseDown={(e) => { e.preventDefault(); pick(s); }}>
                    {s}
                  </button>
                ))}
              </div>
            )}
            <ul id={listId} role="listbox" aria-label={`${exchangeLabel(exchange)} symbols`} className={styles.list}>
              {items.map((i, n) => {
                const starred = isFavourite(favourites, favouriteKey(i.exchange, i.symbol));
                return (
                  <li
                    key={i.symbol}
                    id={`${listId}-${n}`}
                    role="option"
                    aria-selected={i.symbol === value}
                    className={`${styles.opt} ${n === active ? styles.optActive : ''} ${i.symbol === value ? styles.optSelected : ''}`}
                    onMouseDown={(e) => {
                      e.preventDefault();
                      pick(i.symbol);
                    }}
                    onMouseEnter={() => setActive(n)}
                  >
                    <span className={styles.sym}>
                      {i.symbol}
                    </span>
                    <span className={`${styles.price} num`}>{fmtInstrumentPrice(mid(i))}</span>
                    <span className={`${styles.vol} num`}>{i.volume24hUsd !== null ? fmtMoneyWhole(i.volume24hUsd) : '-'}</span>
                    <button
                      type="button"
                      tabIndex={-1}
                      className={`${styles.star} ${starred ? styles.starOn : ''}`}
                      aria-pressed={starred}
                      aria-label={starred ? `Remove ${i.symbol} from favourites` : `Add ${i.symbol} to favourites`}
                      onMouseDown={(e) => {
                        e.preventDefault();
                        e.stopPropagation();
                        toggle(i.exchange, i.symbol);
                      }}
                    >
                      <Star size={14} aria-hidden fill={starred ? 'currentColor' : 'none'} />
                    </button>
                  </li>
                );
              })}
            </ul>
            {result.data && items.length === 0 && (
              <p className={styles.note}>
                {settled === ''
                  ? `The ${exchangeLabel(exchange)} symbol list is not available from the server right now.`
                  : `No ${exchangeLabel(exchange)} symbol matches "${settled}".`}
              </p>
            )}
            {!result.data && result.error && <p className={styles.note}>Could not load the symbol list. Trying again.</p>}
            {!result.data && !result.error && <p className={styles.note}>Loading symbols...</p>}
            {result.data && (
              <p className={styles.foot} aria-live="polite">
                {`Showing ${items.length} of ${total} on ${exchangeLabel(exchange)}, by 24h volume. Type to narrow.`}
              </p>
            )}
          </div>
        )}
      </div>
    </Field>
  );
}
