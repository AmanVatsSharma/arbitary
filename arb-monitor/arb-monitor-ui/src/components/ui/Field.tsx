import { forwardRef, type InputHTMLAttributes, type ReactNode, type SelectHTMLAttributes } from 'react';
import styles from './ui.module.css';

/** Label + control + hint/error. The caller gives the control an `id` equal to `htmlFor`. */
export function Field({
  label,
  htmlFor,
  hint,
  error,
  children,
}: {
  label: string;
  htmlFor: string;
  hint?: ReactNode;
  error?: ReactNode;
  children: ReactNode;
}) {
  return (
    <div className={styles.field}>
      <label className={styles.label} htmlFor={htmlFor}>
        {label}
      </label>
      {children}
      {error ? (
        <p className={styles.error} role="alert">
          {error}
        </p>
      ) : hint ? (
        <p className={styles.hint}>{hint}</p>
      ) : null}
    </div>
  );
}

export interface InputProps extends InputHTMLAttributes<HTMLInputElement> {
  invalid?: boolean;
  /** Tabular monospace digits, right-aligned (prices, sizes). */
  numeric?: boolean;
}

export const Input = forwardRef<HTMLInputElement, InputProps>(function Input(
  { invalid, numeric, className, ...rest },
  ref,
) {
  const classes = [styles.control, invalid ? styles.controlInvalid : '', numeric ? 'num' : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <input
      ref={ref}
      className={classes}
      style={numeric ? { textAlign: 'right' } : undefined}
      aria-invalid={invalid || undefined}
      {...rest}
    />
  );
});

export function Select({
  invalid,
  className,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { invalid?: boolean }) {
  const classes = [styles.control, styles.select, invalid ? styles.controlInvalid : '', className ?? '']
    .filter(Boolean)
    .join(' ');
  return (
    <select className={classes} aria-invalid={invalid || undefined} {...rest}>
      {children}
    </select>
  );
}
