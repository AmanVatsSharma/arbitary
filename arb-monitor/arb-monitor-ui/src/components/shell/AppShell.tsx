'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { ReactNode } from 'react';
import { useMarketStream } from '../../hooks/useMarketStream';
import { useDashboardState } from '../../lib/stream-store';
import { StatusDot, type Tone } from '../ui';
import { Activity } from '../ui/icons';
import styles from './AppShell.module.css';
import { isActive, NAV } from './nav';
import { TopBar } from './TopBar';
import { UtcClock } from './UtcClock';

const CONNECTION: Record<string, { label: string; tone: Tone }> = {
  live: { label: 'Live', tone: 'accent' },
  connecting: { label: 'Connecting', tone: 'neutral' },
  reconnecting: { label: 'Reconnecting', tone: 'warn' },
  offline: { label: 'Offline', tone: 'sell' },
};

export function AppShell({ children }: { children: ReactNode }) {
  // The one market-stream subscription for the whole app, so every page has live data.
  useMarketStream();
  const pathname = usePathname();
  const status = useDashboardState((s) => s.connection.status);
  const conn = CONNECTION[status] ?? CONNECTION.connecting;

  return (
    <div className={styles.shell}>
      <a href="#main" className={styles.skip}>
        Skip to content
      </a>

      <aside className={styles.sidebar}>
        <Link href="/" className={styles.brand} aria-label="Arbitary, overview">
          <Activity size={18} aria-hidden />
          <span className={styles.brandText}>ARBITARY</span>
        </Link>

        <nav aria-label="Primary" className={styles.nav}>
          {NAV.map(({ href, label, icon: Icon }) => {
            const active = isActive(pathname, href);
            return (
              <Link
                key={href}
                href={href}
                className={`${styles.navItem}${active ? ` ${styles.navItemActive}` : ''}`}
                aria-current={active ? 'page' : undefined}
                title={label}
              >
                <Icon size={16} aria-hidden />
                <span className={styles.labelText}>{label}</span>
              </Link>
            );
          })}
        </nav>

        <div className={styles.sidebarFoot}>
          <div title={`Stream: ${conn.label}`}>
            <StatusDot tone={conn.tone}>
              <span className={styles.labelText}>{conn.label}</span>
            </StatusDot>
          </div>
          <UtcClock className={styles.clock} />
        </div>
      </aside>

      <TopBar />

      <main id="main" className={styles.main} tabIndex={-1}>
        <div className={styles.content}>{children}</div>
      </main>
    </div>
  );
}
