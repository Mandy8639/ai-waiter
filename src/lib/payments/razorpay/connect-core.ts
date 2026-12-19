/**
 * Razorpay connect-panel logic, pure and unit-tested
 * (tests/unit/razorpay-connect-core.test.ts); connect.ts and
 * connect-actions.ts do the I/O.
 */

const KEY_ID_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]+$/;

/** The same shape the database enforces in link_restaurant_razorpay_account (20261215090000) — checked in the form first so the error can name Razorpay. */
export function isRazorpayKeyId(value: string): boolean {
  return KEY_ID_PATTERN.test(value);
}

export function keyModeOf(keyId: string): "test" | "live" {
  return keyId.startsWith("rzp_test_") ? "test" : "live";
}

/** Where Razorpay must send this restaurant's events — the restaurant id is in the path because the webhook secret is per-restaurant (api/webhooks/razorpay/[restaurantId]). */
export function webhookUrlFor(origin: string, restaurantId: string): string {
  return `${origin.replace(/\/+$/, "")}/api/webhooks/razorpay/${restaurantId}`;
}

/** The events the restaurant enables on that webhook in Razorpay — the panel lists exactly these, no more. */
export const RAZORPAY_WEBHOOK_EVENTS = [
  "payment_link.paid",
  "payment_link.expired",
  "payment_link.cancelled",
  "refund.processed",
  "refund.failed",
] as const;

export interface RazorpayConnectionInfo {
  keyId: string;
  keyMode: "test" | "live";
  connectedAt: string;
  updatedAt: string;
}

/**
 * What a key probe concluded. "unreachable" is deliberately not a
 * failure state: Razorpay being down, or this deployment being
 * offline, says nothing about the keys, and flipping a working
 * restaurant's panel to an alarm on that evidence would be a false
 * one. Only Razorpay itself refusing the keys (401/403), or stored
 * material that can't even be read, is "auth_failed".
 */
export type RazorpayProbe = "ok" | "auth_failed" | "unreachable";

export function classifyProbeError(error: {
  status?: number;
  message?: string;
}): RazorpayProbe {
  if (error.status === 401 || error.status === 403) return "auth_failed";
  if (error.status !== undefined) return "unreachable";
  // No HTTP answer at all. A network failure's message comes from
  // razorpayFetch ("Couldn't reach Razorpay…"); anything else with no
  // status — an undecryptable stored secret, say — means the stored
  // material is unusable, which is the owner's to fix.
  return error.message?.startsWith("Couldn't reach Razorpay")
    ? "unreachable"
    : "auth_failed";
}

export type RazorpayPanelStatus =
  | { kind: "not_connected" }
  | {
      kind: "connected" | "needs_attention";
      connection: RazorpayConnectionInfo;
      probe: RazorpayProbe;
    };

export function panelStatusFor(
  connection: RazorpayConnectionInfo | null,
  probe: RazorpayProbe,
): RazorpayPanelStatus {
  if (!connection) return { kind: "not_connected" };
  return {
    kind: probe === "auth_failed" ? "needs_attention" : "connected",
    connection,
    probe,
  };
}
