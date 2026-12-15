import { Decimal } from 'decimal.js';

/**
 * Speed in metres per minute, rounded half-up to two decimals.
 * Decimal arithmetic avoids float artefacts such as 1234.565 → 1234.56.
 */
export function speedMPerMin(distanceM: number, flightMs: number): number {
  if (flightMs <= 0) throw new Error(`flight time must be positive, got ${flightMs} ms`);
  return new Decimal(distanceM)
    .times(60_000)
    .div(flightMs)
    .toDecimalPlaces(2, Decimal.ROUND_HALF_UP)
    .toNumber();
}
