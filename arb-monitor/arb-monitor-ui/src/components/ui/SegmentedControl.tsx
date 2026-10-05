'use client';

import type { KeyboardEvent } from 'react';
import styles from './ui.module.css';

export interface SegmentOption<T extends string> {
  value: T;
  label: string;
  /** Colours the selected state for buy/sell toggles only. */
  tone?: 'buy' | 'sell';
  disabled?: boolean;
}

/** A radio group rendered as a segmented control, with roving tabindex and arrow-key navigation. */
export function SegmentedControl<T extends string>({
  value,
  onChange,
  options,
  ariaLabel,
  disabled,
}: {
  value: T;
  onChange: (value: T) => void;
  options: Array<SegmentOption<T>>;
  ariaLabel: string;
  disabled?: boolean;
}) {
  const move = (delta: number) => {
    const n = options.length;
    const i = options.findIndex((o) => o.value === value);
    // Step to the next option that is not disabled (at most one full lap).
    for (let step = 1; step <= n; step++) {
      const next = options[(i + delta * step + n * n) % n];
      if (!next.disabled) {
        onChange(next.value);
        return;
      }
    }
  };
  const onKeyDown = (e: KeyboardEvent) => {
    if (disabled) return;
    if (e.key === 'ArrowRight' || e.key === 'ArrowDown') {
      e.preventDefault();
      move(1);
    } else if (e.key === 'ArrowLeft' || e.key === 'ArrowUp') {
      e.preventDefault();
      move(-1);
    }
  };
  return (
    <div className={styles.seg} role="radiogroup" aria-label={ariaLabel} onKeyDown={onKeyDown}>
      {options.map((o) => (
        <button
          key={o.value}
          type="button"
          role="radio"
          aria-checked={o.value === value}
          tabIndex={o.value === value ? 0 : -1}
          disabled={disabled || o.disabled}
          className={[styles.segItem, o.tone === 'buy' ? styles.segBuy : '', o.tone === 'sell' ? styles.segSell : '']
            .filter(Boolean)
            .join(' ')}
          onClick={() => onChange(o.value)}
        >
          {o.label}
        </button>
      ))}
    </div>
  );
}
