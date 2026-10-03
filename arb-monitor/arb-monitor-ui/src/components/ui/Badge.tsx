import type { ReactNode } from 'react';
import type { LucideIcon } from './icons';
import styles from './ui.module.css';

export type Tone = 'neutral' | 'buy' | 'sell' | 'warn' | 'accent';

const BADGE: Record<Tone, string> = {
  neutral: '',
  buy: styles.badgeBuy,
  sell: styles.badgeSell,
  warn: styles.badgeWarn,
  accent: styles.badgeAccent,
};

export function Badge({ tone = 'neutral', icon: Icon, children }: { tone?: Tone; icon?: LucideIcon; children: ReactNode }) {
  return (
    <span className={[styles.badge, BADGE[tone]].filter(Boolean).join(' ')}>
      {Icon && <Icon size={12} aria-hidden />}
      {children}
    </span>
  );
}

const DOT: Record<Tone, string> = {
  neutral: '',
  buy: styles.statusDotBuy,
  sell: styles.statusDotSell,
  warn: styles.statusDotWarn,
  accent: styles.statusDotAccent,
};

/** A status indicator that is always paired with its text label: colour is never the only signal. */
export function StatusDot({ tone = 'neutral', children }: { tone?: Tone; children: ReactNode }) {
  return (
    <span className={styles.statusRow}>
      <span className={[styles.statusDot, DOT[tone]].filter(Boolean).join(' ')} aria-hidden />
      <span>{children}</span>
    </span>
  );
}
