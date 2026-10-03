'use client';

import { useEffect, useState } from 'react';

/** UTC wall clock, ticking once a second in its own component so the rest of the shell never re-renders. */
export function UtcClock({ className }: { className?: string }) {
  // Empty on the server and first client render so hydration cannot mismatch.
  const [now, setNow] = useState<Date | null>(null);
  useEffect(() => {
    setNow(new Date());
    const id = setInterval(() => setNow(new Date()), 1_000);
    return () => clearInterval(id);
  }, []);
  const text = now ? now.toISOString().slice(11, 19) : '--:--:--';
  return (
    <time className={`num${className ? ` ${className}` : ''}`} dateTime={now?.toISOString()}>
      {text} UTC
    </time>
  );
}
