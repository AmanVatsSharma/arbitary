import Link from 'next/link';
import type { ReactNode } from 'react';
import { CircleX, Info, TriangleAlert } from './icons';
import styles from './ui.module.css';

export type AlertSeverity = 'error' | 'warning' | 'info';

const CLASS: Record<AlertSeverity, string> = {
  error: styles.alertError,
  warning: styles.alertWarning,
  info: styles.alertInfo,
};
const ICON = { error: CircleX, warning: TriangleAlert, info: Info } as const;

export function InlineAlert({
  severity,
  title,
  detail,
  action,
}: {
  severity: AlertSeverity;
  title: string;
  detail?: ReactNode;
  action?: { label: string; href: string };
}) {
  const Icon = ICON[severity];
  return (
    <div className={`${styles.alert} ${CLASS[severity]}`} role={severity === 'info' ? 'note' : 'alert'}>
      <Icon className={styles.alertIcon} size={16} aria-hidden />
      <div className={styles.alertBody}>
        <div className={styles.alertTitle}>{title}</div>
        {detail && <div className={styles.alertDetail}>{detail}</div>}
        {action && (
          <Link href={action.href} className={styles.alertAction}>
            {action.label}
          </Link>
        )}
      </div>
    </div>
  );
}
