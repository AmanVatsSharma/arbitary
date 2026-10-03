import styles from './ui.module.css';

/** Static placeholder (no shimmer) for loading rows. */
export function Skeleton({ width = '100%', height = 12 }: { width?: number | string; height?: number }) {
  return <span className={styles.skeleton} style={{ width, height }} aria-hidden />;
}
