/**
 * Kitchen-delay alerts (20261207090000), the board's half: whether an
 * order on screen is late. The database's kitchen_late_orders() decides
 * the push and the overview; this mirrors it for the kitchen board,
 * which already ticks a clock, so the card says "Late" at the same
 * moment the push goes out. No `server-only`: unit-tested.
 */

export const DEFAULT_KITCHEN_DELAY_MINUTES = 25;
export const KITCHEN_DELAY_STATUSES = ["pending", "confirmed", "preparing"];

/** When the kitchen should have started: placement, or a pickup order's ticket release if later. */
export function lateClockStart(order: {
  createdAt: string;
  pickup: { startAt: string } | null;
}): number {
  const created = new Date(order.createdAt).getTime();
  const release = order.pickup ? new Date(order.pickup.startAt).getTime() : 0;
  return Math.max(created, release);
}

/** Minutes late (0 or more) or null when the order isn't late. A threshold of 0 means alerts are off. */
export function minutesLate(
  order: {
    status: string;
    createdAt: string;
    pickup: { startAt: string } | null;
  },
  now: number,
  thresholdMinutes: number,
): number | null {
  if (thresholdMinutes <= 0) return null;
  if (!KITCHEN_DELAY_STATUSES.includes(order.status)) return null;
  const waited = Math.floor((now - lateClockStart(order)) / 60_000);
  if (waited < thresholdMinutes) return null;
  // The database stops counting after six hours: a forgotten order
  // from earlier isn't "running late", it's lost — and the board's own
  // window already drops it.
  if (waited >= 6 * 60) return null;
  return waited;
}

/** The setting's valid values, matching the database check. */
export function isValidKitchenDelay(minutes: number): boolean {
  return (
    Number.isInteger(minutes) &&
    (minutes === 0 || (minutes >= 5 && minutes <= 180))
  );
}
