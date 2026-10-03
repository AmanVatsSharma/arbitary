import Link from 'next/link';
import type { LucideIcon } from './icons';
import styles from './ui.module.css';

export function EmptyState({
  icon: Icon,
  title,
  detail,
  action,
}: {
  icon: LucideIcon;
  title: string;
  detail?: string;
  action?: { label: string; href: string };
}) {
  return (
    <div className={styles.empty}>
      <div className={styles.emptyIcon}>
        <Icon size={18} aria-hidden />
      </div>
      <div className={styles.emptyTitle}>{title}</div>
      {detail && <p className={styles.emptyDetail}>{detail}</p>}
      {action && (
        <Link
          href={action.href}
          className={`${styles.btn} ${styles.btnPrimary} ${styles.emptyAction}`}
        >
          {action.label}
        </Link>
      )}
    </div>
  );
}
