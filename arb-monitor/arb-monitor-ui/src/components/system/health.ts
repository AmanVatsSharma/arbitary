import type { Tone } from '../ui';

/** Venue health to badge tone: ok is the accent, degraded needs attention, down is an error. */
export function healthTone(status: string | undefined): Tone {
  if (status === 'healthy') return 'accent';
  if (status === 'degraded') return 'warn';
  if (status === 'down') return 'sell';
  return 'neutral';
}

export const healthLabel = (status: string | undefined): string =>
  status ? status.charAt(0).toUpperCase() + status.slice(1) : 'Unknown';
