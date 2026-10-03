/**
 * Start of the current "day" for the daily order limit and daily P&L.
 *
 * OWNER DECISION POINT — this is the single place that defines what "per day" means.
 * Current policy: UTC calendar day (resets at 00:00 UTC).
 * To use a rolling 24-hour window instead, return:
 *   new Date(now.getTime() - 24 * 60 * 60 * 1000)
 */
export function dailyWindowStart(now: Date): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}
