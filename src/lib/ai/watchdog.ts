import "server-only";
import { createClient } from "@/lib/supabase/server";
import { incidentFor, type TurnSummary } from "./watchdog-core";

/**
 * Reports a troubled waiter turn to the owner (the watchdog,
 * 20261206090000). Runs on the diner's own request-scoped client:
 * record_ai_waiter_incident() takes the restaurant and table from the
 * caller's active session, so nothing here can be aimed at another
 * restaurant. Never throws — a health report must not fail the turn it
 * describes.
 */
export async function reportWaiterTurn(
  turn: TurnSummary & { model: string },
): Promise<void> {
  const kind = incidentFor(turn);
  if (!kind) return;
  try {
    const supabase = await createClient();
    const rpc = supabase.rpc.bind(supabase) as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ error: { message: string } | null }>;
    const { error } = await rpc("record_ai_waiter_incident", {
      p_kind: kind,
      p_latency_ms: Math.round(turn.latencyMs),
      p_model: turn.model.slice(0, 200),
    });
    if (error) throw new Error(error.message);
  } catch (error) {
    console.info(
      JSON.stringify({
        event: "ai_watchdog_record_failed",
        timestamp: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      }),
    );
  }
}
