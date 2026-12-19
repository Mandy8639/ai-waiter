/**
 * The paid-state rule, kept out of the "server-only" module on purpose
 * (the codebase's extract-the-core convention) so a unit test can call
 * it: an order is paid when a payment covering it — its own checkout,
 * a tab payment, or a split share, all of which link through
 * payment_orders — has status "succeeded". Only a settled payment
 * counts; a pending one is an abandoned checkout. This is the same
 * rule the diner's tab applies (tab-queries.ts).
 */

export interface OrderPaidState {
  paid: boolean;
  /** How the settled payment was made ("card", "upi", "cash", …), when paid. */
  method: string | null;
}

export interface PaidCoverageRow {
  orderId: string;
  status: string;
  method: string;
}

export function paidStatesFromRows(
  rows: PaidCoverageRow[],
): Map<string, OrderPaidState> {
  const states = new Map<string, OrderPaidState>();
  for (const row of rows) {
    if (row.status !== "succeeded") continue;
    states.set(row.orderId, { paid: true, method: row.method });
  }
  return states;
}
