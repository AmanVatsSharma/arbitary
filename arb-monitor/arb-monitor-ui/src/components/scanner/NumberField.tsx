'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { Field, Input } from '../ui';

/**
 * A number the user types. It keeps the text as typed (so "1." and an empty box are possible mid-edit) and reports
 * NaN for anything that is not a number, which the validators turn into a message next to the field.
 */
export function NumberField({
  id,
  label,
  hint,
  value,
  onChange,
  error,
}: {
  id: string;
  label: string;
  hint?: ReactNode;
  value: number;
  onChange: (n: number) => void;
  error?: string;
}) {
  const [text, setText] = useState(String(value));
  // A value changed from outside (settings loaded, a rule switched): show it, unless it is what the text already says.
  useEffect(() => {
    if (Number.isFinite(value) && Number(text) !== value) setText(String(value));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [value]);

  return (
    <Field label={label} htmlFor={id} hint={hint} error={error}>
      <Input
        id={id}
        numeric
        inputMode="decimal"
        autoComplete="off"
        value={text}
        invalid={!!error}
        onChange={(e) => {
          setText(e.target.value);
          const t = e.target.value.trim();
          onChange(t === '' ? NaN : Number(t));
        }}
      />
    </Field>
  );
}
