import { useId, type ReactNode } from 'react';
import styles from './ui.module.css';

export function Panel({
  title,
  actions,
  footer,
  flush,
  children,
}: {
  title?: ReactNode;
  actions?: ReactNode;
  footer?: ReactNode;
  /** Remove body padding (for tables). */
  flush?: boolean;
  children: ReactNode;
}) {
  const titleId = useId();
  return (
    <section className={styles.panel} aria-labelledby={title ? titleId : undefined}>
      {(title || actions) && (
        <header className={styles.panelHead}>
          {title ? (
            <h2 id={titleId} className={styles.panelTitle}>
              {title}
            </h2>
          ) : (
            <span />
          )}
          {actions && <div className={styles.panelActions}>{actions}</div>}
        </header>
      )}
      <div className={flush ? styles.panelBodyFlush : styles.panelBody}>{children}</div>
      {footer && <footer className={styles.panelFoot}>{footer}</footer>}
    </section>
  );
}

export function PageHeader({
  title,
  description,
  actions,
}: {
  title: string;
  description?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className={styles.pageHeader}>
      <div>
        <h1 className={styles.pageTitle}>{title}</h1>
        {description && <p className={styles.pageDesc}>{description}</p>}
      </div>
      {actions && <div>{actions}</div>}
    </div>
  );
}
