'use client';

import { dismissToast, useToasts, type ToastKind } from '../../lib/toast-store';
import { CircleCheck, CircleX, Info, TriangleAlert, X } from './icons';
import styles from './ui.module.css';

const KIND_CLASS: Record<ToastKind, string> = {
  success: styles.toastSuccess,
  error: styles.toastError,
  warning: styles.toastWarning,
  info: styles.toastInfo,
};
const KIND_ICON = { success: CircleCheck, error: CircleX, warning: TriangleAlert, info: Info } as const;

export function Toaster() {
  const toasts = useToasts();
  return (
    <div className={styles.toasts} role="status" aria-live="polite">
      {toasts.map((t) => {
        const Icon = KIND_ICON[t.kind];
        return (
          <div key={t.id} className={`${styles.toast} ${KIND_CLASS[t.kind]}`}>
            <Icon className={styles.toastIcon} size={16} aria-hidden />
            <div className={styles.toastText}>
              <div className={styles.toastTitle}>{t.title}</div>
              {t.detail && <div className={styles.toastDetail}>{t.detail}</div>}
            </div>
            <button
              type="button"
              className={`${styles.btn} ${styles.btnGhost} ${styles.btnIcon} ${styles.btnSm}`}
              aria-label="Dismiss notification"
              onClick={() => dismissToast(t.id)}
            >
              <X size={14} aria-hidden />
            </button>
          </div>
        );
      })}
    </div>
  );
}
