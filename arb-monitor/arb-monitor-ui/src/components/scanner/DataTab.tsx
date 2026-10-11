'use client';

import { useMemo, useState } from 'react';
import type { ShadowRecord } from '@arb-monitor/shared-types';
import { useShadow } from '../../hooks/useScanner';
import { pruneHistory, useDataStats } from '../../hooks/useTrader';
import { describeError } from '../../lib/error-messages';
import { downloadServerCsv } from '../../lib/download';
import { fmtUtcDateTime } from '../../lib/format';
import { pushToast } from '../../lib/toast-store';
import { lifetimeLabel } from '../../lib/scanner-format';
import { Button, Dialog, EmptyState, Field, Input, Kpi, Panel, Select, Skeleton } from '../ui';
import { Zap } from '../ui/icons';
import styles from './scanner.module.css';
import { ShadowTable } from './ShadowTable';

const fmtBytes = (b: number | null): string => (b === null ? '-' : b < 1024 * 1024 ? `${(b / 1024).toFixed(0)} KB` : `${(b / 1024 / 1024).toFixed(1)} MB`);

/**
 * The data the arbitrage engine keeps: how much, how old, how big; the gaps the scanner has seen (search and filter
 * them); CSV downloads; and clearing out old history. Orders, fills and credentials are never touched from here.
 */
export function DataTab({ scanMs }: { scanMs: number }) {
  const stats = useDataStats();
  const shadow = useShadow(500);
  const [query, setQuery] = useState('');
  const [minLife, setMinLife] = useState('0');
  const [hours, setHours] = useState('168');
  const [pruneTable, setPruneTable] = useState<'arb_shadow' | 'arb_bot_trades'>('arb_shadow');
  const [pruneDays, setPruneDays] = useState('30');
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  const rows = useMemo(() => {
    const q = query.trim().toUpperCase();
    const min = Number(minLife);
    return (shadow.data?.recent ?? []).filter((r: ShadowRecord) => (!q || r.symbol.includes(q)) && r.lifetimeMs >= min);
  }, [shadow.data, query, minLife]);

  const days = Number(pruneDays);
  const daysOk = Number.isInteger(days) && days >= 1 && days <= 3650;
  const tableLabel = pruneTable === 'arb_shadow' ? 'the gaps the scanner saw' : 'the auto-trader trades';

  async function doPrune() {
    setBusy(true);
    try {
      const r = await pruneHistory(pruneTable, days);
      pushToast({ kind: 'success', title: `Deleted ${r.deleted} ${r.deleted === 1 ? 'row' : 'rows'}`, detail: `Everything in ${tableLabel} older than ${days} days.` });
      setConfirm(false);
      void stats.refresh();
    } catch (e) {
      pushToast({ kind: 'error', title: 'Nothing was deleted', detail: describeError(e).detail });
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className={styles.stack}>
      <div className={styles.kpis}>
        {(stats.data?.tables ?? []).map((t) => (
          <Kpi key={t.table} label={t.label} value={t.rows.toLocaleString('en-US')} sub={`${fmtBytes(t.bytes)}${t.oldestAt ? `, since ${fmtUtcDateTime(t.oldestAt).slice(0, 10)}` : ''}`} />
        ))}
        {!stats.data && stats.loading && <Skeleton height={64} />}
      </div>

      <Panel title="Download">
        <div className={styles.downloadRow}>
          <Field label="How far back" htmlFor="dl-hours">
            <Select id="dl-hours" value={hours} onChange={(e) => setHours(e.target.value)}>
              <option value="24">Last 24 hours</option>
              <option value="168">Last 7 days</option>
              <option value="720">Last 30 days</option>
              <option value="8760">Last year</option>
            </Select>
          </Field>
          <Button variant="secondary" onClick={() => void downloadServerCsv('shadow', Number(hours)).catch((e: Error) => pushToast({ kind: 'error', title: 'Download failed', detail: e.message }))}>
            Gaps seen (CSV)
          </Button>
          <Button variant="secondary" onClick={() => void downloadServerCsv('trades', Number(hours)).catch((e: Error) => pushToast({ kind: 'error', title: 'Download failed', detail: e.message }))}>
            Trades (CSV)
          </Button>
        </div>
        <p className={styles.hint}>Files open in any spreadsheet. Times are UTC. At most 20,000 rows each.</p>
      </Panel>

      <Panel title="Clear old history">
        <div className={styles.downloadRow}>
          <Field label="What" htmlFor="pr-table">
            <Select id="pr-table" value={pruneTable} onChange={(e) => setPruneTable(e.target.value as 'arb_shadow' | 'arb_bot_trades')}>
              <option value="arb_shadow">Gaps the scanner saw</option>
              <option value="arb_bot_trades">Auto-trader trades</option>
            </Select>
          </Field>
          <Field label="Older than (days)" htmlFor="pr-days" error={daysOk ? undefined : 'Enter a whole number of days from 1 to 3650.'}>
            <Input id="pr-days" numeric inputMode="numeric" value={pruneDays} onChange={(e) => setPruneDays(e.target.value)} invalid={!daysOk} />
          </Field>
          <Button variant="danger" disabled={!daysOk} onClick={() => setConfirm(true)}>
            Delete old rows
          </Button>
        </div>
        <p className={styles.hint}>Only these two history tables can be cleared. Your orders, fills, keys and settings are never touched here.</p>
      </Panel>

      <Panel title="Gaps the scanner saw" flush>
        <div className={styles.filtersInline}>
          <Field label="Pair" htmlFor="sh-q">
            <Input id="sh-q" value={query} placeholder="e.g. GMT" onChange={(e) => setQuery(e.target.value)} />
          </Field>
          <Field label="Stayed open at least" htmlFor="sh-life">
            <Select id="sh-life" value={minLife} onChange={(e) => setMinLife(e.target.value)}>
              <option value="0">Any time</option>
              <option value="3000">One scan ({lifetimeLabel(3000, scanMs)} or more)</option>
              <option value="30000">30 seconds</option>
              <option value="300000">5 minutes</option>
            </Select>
          </Field>
          <span className={styles.count}>{shadow.data ? `${rows.length} of ${shadow.data.recent.length} shown` : ''}</span>
        </div>
        {shadow.data && shadow.data.open.length > 0 && (
          <>
            <h3 className={styles.sub}>Open right now</h3>
            <ShadowTable rows={shadow.data.open} open scanMs={scanMs} />
          </>
        )}
        <h3 className={styles.sub}>Closed</h3>
        {rows.length > 0 ? <ShadowTable rows={rows} open={false} scanMs={scanMs} /> : <EmptyState icon={Zap} title="Nothing matches" detail="A gap is recorded when it becomes profitable after fees and has no warning." />}
      </Panel>

      <Dialog
        open={confirm}
        title="Delete old history?"
        onClose={() => setConfirm(false)}
        dismissible={!busy}
        footer={
          <>
            <Button variant="ghost" onClick={() => setConfirm(false)} disabled={busy}>
              Keep it
            </Button>
            <Button variant="danger" loading={busy} onClick={() => void doPrune()}>
              Delete
            </Button>
          </>
        }
      >
        <p>
          This permanently deletes everything in {tableLabel} that is older than {days} days. It cannot be undone. Download a CSV first if you want to keep it.
        </p>
      </Dialog>
    </div>
  );
}
