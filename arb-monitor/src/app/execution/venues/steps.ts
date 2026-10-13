/*
 * Decimal-safe rounding to an exchange's step (size) and tick (price). Exchanges publish these as decimal strings
 * ("0.00001000"); binary floats cannot hold them exactly, so the result is always written back with exactly as many
 * decimals as the step has, and a tiny epsilon absorbs float noise in the division.
 */

/** How many decimals a step is written with, ignoring trailing zeros ("0.00001000" is 5, "1.00000000" is 0). */
export const decimalsOfStep = (step: string): number => (step.split('.')[1] ?? '').replace(/0+$/, '').length;

const trimZeros = (s: string): string => (s.includes('.') ? s.replace(/\.?0+$/, '') : s);

/** The largest multiple of `step` that does not exceed `x`, never rounding up past what the user has. */
export function floorToStep(x: number, step: string): string {
  const unit = parseFloat(step);
  return trimZeros((Math.floor(x / unit + 1e-9) * unit).toFixed(decimalsOfStep(step)));
}

/** The nearest multiple of `step` (for a price: the nearest tick to what the user typed). */
export function roundToStep(x: number, step: string): string {
  const unit = parseFloat(step);
  return trimZeros((Math.round(x / unit) * unit).toFixed(decimalsOfStep(step)));
}

/** The smallest multiple of `step` that is not below `x` (for a price cap that must never end up under the price it protects). */
export function ceilToStep(x: number, step: string): string {
  const unit = parseFloat(step);
  return trimZeros((Math.ceil(x / unit - 1e-9) * unit).toFixed(decimalsOfStep(step)));
}
