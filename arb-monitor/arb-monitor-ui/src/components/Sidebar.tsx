'use client';

import { useState } from 'react';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { EXCHANGE_KEYS, EXCHANGE_META } from './exchange-meta';
import styles from './Sidebar.module.css';

type NavSection = {
  label: string;
  items: Array<{ href: string; label: string; icon?: string }>;
};

const NAV: NavSection[] = [
  {
    label: 'Market',
    items: [
      { href: '/', label: 'Dashboard' },
      { href: '/dashboard/quotes', label: 'Quotes Matrix' },
    ],
  },
  {
    label: 'Trading',
    items: [
      { href: '/trade', label: 'Place Order' },
      { href: '/trade', label: 'Auto-Trade', icon: '⚡' },
      { href: '/trade', label: 'Trade History' },
    ],
  },
  {
    label: 'Analytics',
    items: [
      { href: '/analytics', label: 'PnL' },
      { href: '/analytics', label: 'Reports' },
      { href: '/analytics', label: 'Spread Analysis' },
    ],
  },
  {
    label: 'Risk',
    items: [
      { href: '/risk', label: 'Risk Monitor' },
      { href: '/risk', label: 'Positions' },
    ],
  },
  {
    label: 'System',
    items: [
      { href: '/system', label: 'Latency' },
      { href: '/system', label: 'Settings' },
    ],
  },
];

export function Sidebar() {
  const pathname = usePathname();
  const [openSections, setOpenSections] = useState<Record<string, boolean>>({
    Market: true,
    Trading: true,
    Analytics: false,
    Risk: false,
    System: false,
  });

  const toggle = (label: string) =>
    setOpenSections((s) => ({ ...s, [label]: !s[label] }));

  const isActive = (href: string) =>
    href === '/'
      ? pathname === '/'
      : pathname.startsWith(href);

  return (
    <aside className={styles.sidebar}>
      {/* Logo */}
      <div className={styles.logoArea}>
        <div className={styles.logoText}>
          ARB<span className={styles.logoDot}>·</span>MONITOR
        </div>
        <div className={styles.logoSub}>Cross-Exchange Terminal</div>
      </div>

      {/* Exchange dots */}
      <div className={styles.exDots}>
        {EXCHANGE_KEYS.map((key) => (
          <span
            key={key}
            className={styles.exDot}
            style={{ background: EXCHANGE_META[key].color }}
            title={EXCHANGE_META[key].label}
          />
        ))}
        <span className={styles.exLabel}>4 venues</span>
      </div>

      {/* Nav */}
      <nav className={styles.sidebarScroll}>
        {NAV.map((section) => {
          const isOpen = openSections[section.label];
          return (
            <div key={section.label} className={styles.navGroup}>
              <button
                className={styles.navGroupHead}
                onClick={() => toggle(section.label)}
              >
                <span className={styles.navGroupLabel}>{section.label}</span>
                <span
                  className={styles.navChevron}
                  data-open={isOpen}
                >
                  ▸
                </span>
              </button>
              {isOpen && (
                <ul className={styles.navList}>
                  {section.items.map((item) => {
                    const active = isActive(item.href);
                    return (
                      <li key={item.href + item.label}>
                        <Link
                          href={item.href}
                          className={`${styles.navItem} ${active ? styles.navActive : ''}`}
                          data-active={active || undefined}
                        >
                          {item.icon && <span className={styles.navIcon}>{item.icon}</span>}
                          {item.label}
                        </Link>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          );
        })}
      </nav>

      {/* Footer */}
      <div className={styles.sidebarFoot}>
        <span className={styles.version}>v0.2 · alpha</span>
        <span className={styles.conn}>● SSE stream active</span>
      </div>
    </aside>
  );
}
