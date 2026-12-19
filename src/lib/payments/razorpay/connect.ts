import "server-only";

import { createClient } from "@/lib/supabase/server";
import {
  RazorpayError,
  probeRazorpayKeys,
  razorpayCredentialsFor,
} from "./api";
import {
  classifyProbeError,
  panelStatusFor,
  type RazorpayConnectionInfo,
  type RazorpayPanelStatus,
  type RazorpayProbe,
} from "./connect-core";

/**
 * The connect panel's state, read fresh on every Payments-page load:
 * the stored connection (through get_razorpay_connection, which
 * re-checks the caller's role itself) plus a live probe of the stored
 * keys against Razorpay — one harmless authenticated read. A panel
 * that only ever said "connected" because a row exists would keep
 * saying it after the restaurant rotated or revoked its keys in
 * Razorpay; the probe is what makes "Needs attention" a real state.
 */
export async function getRazorpayPanelStatus(
  restaurantId: string,
): Promise<RazorpayPanelStatus> {
  const supabase = await createClient();
  const { data, error } = await supabase.rpc("get_razorpay_connection", {
    p_restaurant_id: restaurantId,
  });
  if (error || !data || data.length === 0) {
    return panelStatusFor(null, "ok");
  }

  const row = data[0];
  const connection: RazorpayConnectionInfo = {
    keyId: row.key_id,
    keyMode: row.key_mode === "test" ? "test" : "live",
    connectedAt: row.created_at,
    updatedAt: row.updated_at,
  };

  let probe: RazorpayProbe;
  try {
    const creds = await razorpayCredentialsFor(restaurantId);
    await probeRazorpayKeys(creds);
    probe = "ok";
  } catch (e) {
    probe = classifyProbeError(
      e instanceof RazorpayError
        ? e
        : { message: e instanceof Error ? e.message : undefined },
    );
  }
  return panelStatusFor(connection, probe);
}
