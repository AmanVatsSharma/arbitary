export type StatusTone = 'neutral' | 'accent' | 'warn' | 'sell';

const LABEL: Record<string, string> = {
  pending: 'Pending',
  submitted: 'Open',
  partially_filled: 'Partially filled',
  filled: 'Filled',
  cancelled: 'Cancelled',
  failed: 'Failed',
  unknown: 'Unconfirmed',
};

const TONE: Record<string, StatusTone> = {
  filled: 'accent',
  failed: 'sell',
  cancelled: 'warn',
  unknown: 'warn',
};

/** Human label for an order status; an unrecognised value is shown verbatim rather than hidden. */
export const statusLabel = (status: string): string => LABEL[status] ?? status;

export const statusTone = (status: string): StatusTone => TONE[status] ?? 'neutral';
