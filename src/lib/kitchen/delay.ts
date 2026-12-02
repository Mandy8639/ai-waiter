import "server-only";
import { createClient } from "@/lib/supabase/server";
import { DEFAULT_KITCHEN_DELAY_MINUTES } from "./delay-core";

/**
 * Kitchen-delay alerts (20261207090000): reads for the kitchen board and
 * the overview, through the RLS-respecting client. Any failure reads as
 * "no late orders" / the default threshold: neither page breaks over it.
 */

export async function getKitchenDelayMinutes(
  restaurantId: string,
): Promise<number> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("restaurant_settings")
    // kitchen_delay_minutes postdates database.types.ts.
    .select("kitchen_delay_minutes" as "restaurant_id")
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  const value = (data as { kitchen_delay_minutes?: number } | null)
    ?.kitchen_delay_minutes;
  return typeof value === "number" ? value : DEFAULT_KITCHEN_DELAY_MINUTES;
}

export interface LateKitchenOrder {
  orderId: string;
  orderNumber: number;
  minutesWaiting: number;
  status: string;
}

export async function getLateKitchenOrders(
  restaurantId: string,
): Promise<LateKitchenOrder[]> {
  const supabase = await createClient();
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>;
  const { data, error } = await rpc("get_late_kitchen_orders", {
    p_restaurant_id: restaurantId,
  });
  if (error || !Array.isArray(data)) return [];
  return (
    data as Array<{
      order_id: string;
      order_number: number | string;
      minutes_waiting: number;
      status: string;
    }>
  ).map((row) => ({
    orderId: row.order_id,
    orderNumber: Number(row.order_number),
    minutesWaiting: row.minutes_waiting,
    status: row.status,
  }));
}
