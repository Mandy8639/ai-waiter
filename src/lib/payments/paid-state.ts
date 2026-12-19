import "server-only";

import type { createClient } from "@/lib/supabase/server";
import {
  paidStatesFromRows,
  type OrderPaidState,
  type PaidCoverageRow,
} from "./paid-state-core";

export type { OrderPaidState } from "./paid-state-core";

type SupabaseServerClient = Awaited<ReturnType<typeof createClient>>;

/**
 * Which of these orders have a settled payment against them, and how
 * they paid — the read behind the Paid badges on the kitchen board and
 * the order history. The rule itself lives in paid-state-core.ts.
 *
 * Unlike tab-queries' copy of this read, a failure here does NOT throw:
 * that read decides what a diner is charged, so it must fail loudly,
 * while this one only decides whether a badge renders. On error the
 * map comes back empty — badges absent, exactly the pre-badge
 * behaviour — rather than the board or history page going down, and
 * never a wrong "Paid".
 */
export async function getOrderPaidStates(
  supabase: SupabaseServerClient,
  orderIds: string[],
): Promise<Map<string, OrderPaidState>> {
  if (orderIds.length === 0) return new Map();

  const { data, error } = await supabase
    .from("payment_orders")
    .select("order_id, order_payments!inner(status, method)")
    .in("order_id", orderIds);

  if (error || !data) return new Map();

  const rows: PaidCoverageRow[] = data.map((row) => {
    // PostgREST types an embedded to-one relation as an array; at
    // runtime an !inner join on a to-one gives the object itself (the
    // same cast tab-queries.ts makes).
    const payment = row.order_payments as unknown as {
      status: string;
      method: string;
    };
    return {
      orderId: row.order_id,
      status: payment.status,
      method: payment.method,
    };
  });

  return paidStatesFromRows(rows);
}
