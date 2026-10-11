'use client';

import { useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { useScanOpportunities, useScannerStatus, useShadow } from '../../hooks/useScanner';
import { haltTrader, useTraderState } from '../../hooks/useTrader';
import { describeError } from '../../lib/error-messages';
import { exchangeLabel } from '../../lib/exchange-meta';
import { fmtMoneyWhole, fmtSignedMoney } from '../../lib/format';
import { fmtBps, lifetimeLabel } from '../../lib/scanner-format';
import { modeLabel } from '../../lib/trader-format';
import { pushToast } from '../../lib/toast-store';
import { Button, InlineAlert, Kpi, PageHeader } from '../ui';
import { DataTab } from './DataTab';
import { OpportunitiesTab } from './OpportunitiesTab';
import styles from './scanner.module.css';
import { SettingsTab } from './SettingsTab';
import { TraderTab } from './TraderTab';

type Tab = 'gaps' | 'trader' | 'data' | 'settings';

const TABS: Array<{ id: Tab; label: string }> = [
  { id: 'gaps', label: 'Gaps' },
  { id: 'trader', label: 'Auto-trader' },
  { id: 'data', label: 'Data' },
  { id: 'settings', label: 'Settings' },
];

const isTab = (v: string | null): v is Tab => TABS.some((t) => t.id === v);

/**
 * The arbitrage page: every USDT pair on two or more exchanges ranked by what is left of the gap after fees (Gaps), the
 * auto-trader that can act on them (Auto-trader), the history it and the scanner keep (Data), and the fees and
 * thresholds every figure assumes (Settings). The scanner places nothing; the trader does so only in live mode.
 */
export function ScannerClient() {
  const search = useSearchParams();
  const [tab, setTab] = useState<Tab>(() => {
    const t = search.get('tab');
    return isTab(t) ? t : 'gaps';
  });
  const changeTab = (t: Tab) => {
    setTab(t);
    const url = new URL(window.location.href);
    url.searchParams.set('tab', t);
    window.history.replaceState(null, '', url);
  };

  const scan = useScanOpportunities({ limit: 500, minNetBps: -1000, includeFlagged: true });
  const shadow = useShadow(100);
  const status = useScannerStatus();
  const trader = useTraderState();
  const [stopping, setStopping] = useState(false);

  const s = shadow.data?.summary;
  const scanMs = status.data?.scanIntervalMs ?? s?.scanIntervalMs ?? 3000;
  const state = trader.data;
  const bestClean = scan.data?.items.find((i) => i.flags.length === 0)?.netBps ?? null;
  const fees = status.data
    ? Object.entries(status.data.feeBps)
        .map(([ex, bps]) => `${exchangeLabel(ex)} ${(bps / 100).toFixed(2)}%`)
        .join(', ')
    : '';

  async function stop() {
    setStopping(true);
    try {
      await haltTrader();
      pushToast({ kind: 'success', title: 'Stopped', detail: 'The auto-trader is off.' });
      void trader.refresh();
    } catch (e) {
      pushToast({ kind: 'error', title: 'Could not stop it', detail: describeError(e).detail });
    } finally {
      setStopping(false);
    }
  }

  return (
    <>
      <PageHeader
        title="Arbitrage"
        description="Buy a coin where it is cheaper and sell it where it is dearer, at the same moment. The scanner ranks every USDT pair by what is left of the gap after fees; the auto-trader can act on the good ones."
      />

      <div className={styles.stack}>
        {state?.mode === 'live' && (
          <div className={styles.liveBanner} role="alert">
            <span>
              <strong>LIVE.</strong> The auto-trader is sending real orders to your exchanges.
            </span>
            <Button variant="danger" size="sm" loading={stopping} onClick={() => void stop()}>
              Stop now
            </Button>
          </div>
        )}
        {state?.mode === 'dry_run' && (
          <div className={styles.dryBanner} role="status">
            <span>
              <strong>Dry run.</strong> The auto-trader is deciding as if it were live and recording what it would have made. No order is sent.
            </span>
            <button type="button" className={styles.linkBtn} onClick={() => changeTab('trader')}>
              See the results
            </button>
          </div>
        )}
        {status.data && !status.data.enabled && <InlineAlert severity="warning" title="The scanner is switched off on this server" detail="Set SCANNER_ENABLED to true to turn it on." />}

        <div className={styles.kpis}>
          <Kpi label="Pairs compared" value={scan.data ? String(scan.data.symbolsScanned) : '-'} sub="on two or more exchanges" />
          <Kpi label="Profitable now" value={scan.data ? String(scan.data.profitableNow) : '-'} tone={scan.data && scan.data.profitableNow > 0 ? 'buy' : undefined} sub="after fees, no warning flags" />
          <Kpi label="Best clean gap" value={bestClean === null ? '-' : fmtBps(bestClean)} tone={bestClean === null ? undefined : bestClean > 0 ? 'buy' : 'sell'} sub="after fees" />
          <Kpi label="Gaps seen in 24 h" value={s ? String(s.count + s.openNow) : '-'} sub={s ? `${s.openNow} open now` : undefined} />
          <Kpi label="Longest stayed open" value={s ? lifetimeLabel(s.longestLifetimeMs, scanMs) : '-'} sub={s && s.medianLifetimeMs !== null ? `median ${lifetimeLabel(s.medianLifetimeMs, scanMs)}` : undefined} />
          <Kpi label="Would have made" value={s ? fmtSignedMoney(s.hypotheticalProfitUsd) : '-'} sub="last 24 h, not real" />
          <Kpi label="Auto-trader" value={state ? modeLabel(state.mode) : '-'} sub={state && state.mode !== 'off' ? `${state.tradesLastHour} of ${state.settings.trader.maxTradesPerHour} trades this hour` : 'not trading'} />
        </div>

        <div className={styles.tabs} role="tablist" aria-label="Arbitrage sections">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              id={`tab-${t.id}`}
              aria-selected={tab === t.id}
              aria-controls={`panel-${t.id}`}
              tabIndex={tab === t.id ? 0 : -1}
              className={tab === t.id ? styles.tabOn : styles.tab}
              onClick={() => changeTab(t.id)}
              onKeyDown={(e) => {
                if (e.key !== 'ArrowRight' && e.key !== 'ArrowLeft') return;
                const i = TABS.findIndex((x) => x.id === tab);
                const next = TABS[(i + (e.key === 'ArrowRight' ? 1 : TABS.length - 1)) % TABS.length];
                changeTab(next.id);
                document.getElementById(`tab-${next.id}`)?.focus();
              }}
            >
              {t.label}
            </button>
          ))}
        </div>

        <div role="tabpanel" id={`panel-${tab}`} aria-labelledby={`tab-${tab}`} className={styles.stack}>
          {tab === 'gaps' && (
            <>
              <OpportunitiesTab scan={scan} status={status.data ?? null} trader={state?.settings.trader ?? null} onChanged={() => void trader.refresh()} />
              <div className={styles.notes}>
                <h2>How to read this</h2>
                <ul>
                  <li>
                    <strong>After fees</strong> is the price gap minus the taker fee on both sides{fees ? ` (${fees})` : ''}. Positive means a profit at those fees; most pairs are negative. Change the fees on the Settings tab if your accounts pay less.
                  </li>
                  <li>
                    <strong>Size and profit</strong> come from walking both order books level by level, up to {status.data ? fmtMoneyWhole(status.data.limits.maxNotionalUsd) : 'the per-order cap'} of buying. A wide gap on thin books is worth cents.
                  </li>
                  <li>
                    <strong>Warnings</strong> are shown, never hidden silently: a gap of hundreds of percent is almost always the same ticker on two different assets, or an illiquid market.
                  </li>
                  <li>
                    <strong>Time</strong> is measured by scans every {Math.round(scanMs / 1000)} seconds, so a gap seen once lived under {Math.round(scanMs / 1000)} seconds. Orders from this server take 13 to 140 ms to reach the exchanges, so a gap that stays open for
                    tens of seconds is not a race, but one that closes within a second would be.
                  </li>
                  <li>
                    Everything here is what the scanner <em>saw</em>. It is not a trade, and it is not proof a trade would have filled at those prices.
                  </li>
                </ul>
              </div>
            </>
          )}
          {tab === 'trader' && <TraderTab state={state ?? null} onChanged={() => void trader.refresh()} />}
          {tab === 'data' && <DataTab scanMs={scanMs} />}
          {tab === 'settings' &&
            (state ? (
              <SettingsTab key={JSON.stringify(state.settings.scanner)} settings={state.settings.scanner} onSaved={() => { void trader.refresh(); void status.refresh(); void scan.refresh(); }} />
            ) : (
              <InlineAlert severity="info" title="Loading the settings" detail="One moment." />
            ))}
        </div>
      </div>
    </>
  );
}
