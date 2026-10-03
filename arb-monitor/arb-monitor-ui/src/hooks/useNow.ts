'use client';

import { useEffect, useState } from 'react';

/** Current epoch ms, refreshed on an interval, so values derived from "age" re-evaluate even when no data arrives. */
export function useNow(intervalMs = 1_000): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), intervalMs);
    return () => clearInterval(id);
  }, [intervalMs]);
  return now;
}
