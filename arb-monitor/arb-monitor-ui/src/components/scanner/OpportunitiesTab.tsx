'use client';

import { useMemo, useState } from 'react';
import type { ExchangeType, ScanOpportunity, ScanResult, ScannerStatus, TraderSettings } from '@arb-monitor/shared-types';
import { saveArbitrageSettings } from '../../hooks/useTrader';
import type { Resource } from '../../lib/use-resource';
import { describeError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole, fmtSignedMoney } from '../../lib/format';
import { fmtInstrumentPrice } from '../../lib/instruments';
import { filterOpportunities, sortOpportunities, thinnerVolume, type SortDir, type SortKey } from '../../lib/opportunity-table';
import { flagChip, flagLabel, fmtBps } from '../../lib/scanner-format';
import { ALL_EXCHANGES } from '../../lib/settings-form';
import { pushToast } from '../../lib/toast-store';
import { Badge, EmptyState, Field, InlineAlert, Input, Select, Skeleton } from '../ui';
import { Zap } from '../ui/icons';
import table from '../ui/table.module.css';
import { OpportunityDialog } from './OpportunityDialog';
import styles from './scanner.module.css';

const PAGE = 100;

const MIN_NET = [
  { value: '-1000', label: 'Any gap' },
  { value: '-10', label: 'After fees -10 bps or better' },
  { value: '0', label: 'Profitable after fees' },
  { value: '5', label: '+5 bps or better' },
  { value: '10', label: '+10 bps or better' },
];
const MIN_VOL = [
  { value: '0', label: 'Any volume' },
  { value: '250000', label: '$250k a day' },
  { value: '1000000', label: '$1M a day' },
  { value: '5000000', label: '$5M a day' },
];

function Th({ label, sortKey, active, dir, onSort, numeric }: { label: string; sortKey: SortKey; active: SortKey; dir: SortDir; onSort: (k: SortKey) => void; numeric?: boolean }) {
  const on = active === sortKey;
  return (
    <th scope="col" className={numeric ? table.n : undefined} aria-sort={on ? (dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
      <button type="button" className={`${styles.sortBtn} ${on ? styles.sortOn : ''}`} onClick={() => onSort(sortKey)}>
        {label}
        {on ? (dir === 'asc' ? ' (low first)' : ' (high first)') : ''}
      </button>
    </th>
  );
}

/** Every gap the scanner sees: search, filter by exchange, gap and volume, sort by any column, open a gap for its details. */
export function OpportunitiesTab({ scan, status, trader, onChanged }: { scan: Resource<ScanResult>; status: ScannerStatus | null; trader: TraderSettings | null; onChanged: () => void }) {
  const [query, setQuery] = useState('');
  const [exchanges, setExchanges] = useState<ExchangeType[]>([]);
  const [minNet, setMinNet] = useState('-10');
  const [minVol, setMinVol] = useState('250000');
  const [flagged, setFlagged] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('net');
  const [sortDir, setSortDir] = useState<SortDir>('desc');
  const [shown, setShown] = useState(PAGE);
  const [picked, setPicked] = useState<ScanOpportunity | null>(null);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const filtered = filterOpportunities(scan.data?.items ?? [], { query, exchanges, minNetBps: Number(minNet), minVolumeUsd: Number(minVol), includeFlagged: flagged });
    return sortOpportunities(filtered, sortKey, sortDir);
  }, [scan.data, query, exchanges, minNet, minVol, flagged, sortKey, sortDir]);

  const sort = (k: SortKey) => {
    if (k === sortKey) setSortDir((d) => (d === 'asc' ? 'desc' : 'asc'));
    else {
      setSortKey(k);
      setSortDir(k === 'symbol' || k === 'age' ? 'asc' : 'desc');
    }
  };
  const toggleExchange = (e: ExchangeType) => setExchanges((cur) => (cur.includes(e) ? cur.filter((x) => x !== e) : [...cur, e]));

  async function change(update: { blockSymbols?: string[]; allowSymbols?: string[] }, done: string) {
    setBusy(true);
    try {
      await saveArbitrageSettings({ trader: update });
      pushToast({ kind: 'success', title: done });
      onChanged();
      setPicked(null);
    } catch (e) {
      pushToast({ kind: 'error', title: 'Could not save', detail: describeError(e).detail });
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className={styles.filters}>
        <Field label="Search" htmlFor="opp-q">
          <Input id="opp-q" value={query} placeholder="Coin or pair, e.g. GMT" onChange={(e) => setQuery(e.target.value)} />
        </Field>
        <Field label="Gap after fees" htmlFor="opp-net">
          <Select id="opp-net" value={minNet} onChange={(e) => setMinNet(e.target.value)}>
            {MIN_NET.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Volume" htmlFor="opp-vol">
          <Select id="opp-vol" value={minVol} onChange={(e) => setMinVol(e.target.value)}>
            {MIN_VOL.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </Field>
        <div className={styles.chipsWrap}>
          <span className={styles.chipsLabel}>Only between</span>
          <div className={styles.chips} role="group" aria-label="Exchanges">
            {ALL_EXCHANGES.map((e) => (
              <button key={e} type="button" className={exchanges.includes(e) ? styles.chipOn : styles.chip} aria-pressed={exchanges.includes(e)} onClick={() => toggleExchange(e)}>
                {exchangeLabel(e)}
              </button>
            ))}
          </div>
        </div>
        <label className={styles.check}>
          <input type="checkbox" checked={flagged} onChange={(e) => setFlagged(e.target.checked)} />
          Show rows with warnings
        </label>
      </div>

      <p className={styles.count}>
        {scan.data ? `${rows.length} of ${scan.data.items.length} gaps shown` : ''}
        {scan.data && scan.data.items.length >= 500 ? ' (the best 500 are kept)' : ''}
      </p>

      {!scan.data && scan.loading ? (
        <div className={styles.pad}>
          <Skeleton height={14} />
          <Skeleton height={14} />
          <Skeleton height={14} width="70%" />
        </div>
      ) : !scan.data ? (
        <InlineAlert severity="error" title="The scanner did not answer" detail="Try again in a moment." />
      ) : scan.data.at === 0 ? (
        <EmptyState icon={Zap} title="The first scan has not finished yet" detail="Prices for every pair are loading. This takes a few seconds after the server starts." />
      ) : rows.length === 0 ? (
        <EmptyState icon={Zap} title="No gap matches these filters" detail="Most pairs have a gap smaller than the fees. Loosen the filters to see them." />
      ) : (
        <div className={table.wrap}>
          <table className={table.table}>
            <thead>
              <tr>
                <Th label="Pair" sortKey="symbol" active={sortKey} dir={sortDir} onSort={sort} />
                <th scope="col">Buy on</th>
                <th scope="col" className={table.n}>
                  Ask
                </th>
                <th scope="col">Sell on</th>
                <th scope="col" className={table.n}>
                  Bid
                </th>
                <Th label="Gap" sortKey="gross" active={sortKey} dir={sortDir} onSort={sort} numeric />
                <Th label="After fees" sortKey="net" active={sortKey} dir={sortDir} onSort={sort} numeric />
                <th scope="col" className={table.n}>
                  Size
                </th>
                <Th label="Profit at size" sortKey="profit" active={sortKey} dir={sortDir} onSort={sort} numeric />
                <Th label="24h volume" sortKey="volume" active={sortKey} dir={sortDir} onSort={sort} numeric />
                <Th label="Age" sortKey="age" active={sortKey} dir={sortDir} onSort={sort} numeric />
                <th scope="col">Notes</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((i) => {
                const vol = thinnerVolume(i);
                return (
                  <tr key={`${i.symbol}-${i.buyExchange}-${i.sellExchange}`} className={styles.clickRow} onClick={() => setPicked(i)}>
                    <td>
                      <button type="button" className={styles.pairBtn} onClick={() => setPicked(i)} aria-label={`Details for ${i.symbol}`}>
                        {i.symbol}
                      </button>
                    </td>
                    <td>{exchangeLabel(i.buyExchange)}</td>
                    <td className={table.n}>{fmtInstrumentPrice(i.buyAsk)}</td>
                    <td>{exchangeLabel(i.sellExchange)}</td>
                    <td className={table.n}>{fmtInstrumentPrice(i.sellBid)}</td>
                    <td className={table.n}>{fmtBps(i.grossBps)}</td>
                    <td className={`${table.n} ${i.netBps > 0 ? 'buy' : 'sell'}`}>{fmtBps(i.netBps)}</td>
                    <td className={table.n}>{i.sizing ? `${fmtMoneyWhole(i.sizing.notionalUsd)}${i.sizing.cappedByLimit ? '+' : ''}` : '-'}</td>
                    <td className={`${table.n} ${i.sizing ? 'buy' : ''}`}>{i.sizing ? fmtSignedMoney(i.sizing.netProfitUsd) : '-'}</td>
                    <td className={table.n}>{vol === null ? '-' : fmtMoneyWhole(vol)}</td>
                    <td className={table.n}>{(i.worstAgeMs / 1000).toFixed(1)} s</td>
                    <td>
                      <span className={styles.flags}>
                        {i.flags.map((f) => (
                          <span key={f} title={flagLabel(f)}>
                            <Badge tone="warn">{flagChip(f)}</Badge>
                          </span>
                        ))}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {rows.length > shown && (
        <p className={styles.more}>
          <button type="button" onClick={() => setShown((n) => n + PAGE)}>
            Show {Math.min(PAGE, rows.length - shown)} more
          </button>
        </p>
      )}

      <OpportunityDialog
        opp={picked}
        status={status}
        trader={trader}
        busy={busy}
        onClose={() => setPicked(null)}
        onBlock={(s) => trader && void change({ blockSymbols: [...new Set([...trader.blockSymbols, s])].sort(), allowSymbols: trader.allowSymbols.filter((x) => x !== s) }, `${s} will never be traded`)}
        onAllowOnly={(s) => void change({ allowSymbols: [s] }, `The trader will trade only ${s}`)}
      />
    </>
  );
}
