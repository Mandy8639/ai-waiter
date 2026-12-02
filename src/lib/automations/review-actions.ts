"use server";

import { createHash } from "node:crypto";
import { revalidatePath } from "next/cache";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { emailConfig } from "@/lib/email/config";
import { sendWithResend } from "@/lib/email/resend";
import { renderRecoveryApology } from "@/lib/email/templates";
import type { AutomationToggleState } from "@/lib/guests/capture-actions";
import { draftApology } from "./apology-draft";
import { isAiFeatureAllowed } from "@/lib/admin/restaurant-switches";
import { switchedOffMessage } from "@/lib/admin/restaurant-switches-core";
import { APOLOGY_MAX, normalizeApologyText } from "./review-core";
import { unsubscribeLinks } from "@/lib/guests/unsubscribe-core";

/**
 * The owner's side of reviews & recovery (Growth Suite A3,
 * 20261205090000). Every rule — whose alert, whether it's still open,
 * the guest's consent, once per visit — is in the database functions
 * and tested in tests/integration/db/review-requests.test.ts; each one
 * finds the alert first and checks the caller against THAT alert's
 * restaurant, so the restaurant id here only shapes the error message
 * (authorizeRestaurantAction) and can't aim anything elsewhere.
 */

type Rpc = (
  fn: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

export interface RecoveryActionResult {
  ok: boolean;
  error?: string;
  draft?: string;
  source?: "ai" | "template";
}

function friendly(message: string): string {
  if (message.includes("REVIEW_LINK_MISSING")) {
    return "Add your Google review link first — the automation never runs without one.";
  }
  if (message.includes("RECOVERY_ALERT_CLOSED")) {
    return "This alert has already been handled.";
  }
  if (message.includes("RECOVERY_ALREADY_SENT")) {
    return "An apology has already been sent for this visit.";
  }
  if (message.includes("RECOVERY_NO_CONSENT")) {
    return "This guest hasn't agreed to email, so nothing can be sent to them.";
  }
  if (message.includes("RECOVERY_DRAFT_LIMIT")) {
    return "That's the most AI redrafts for one alert — edit the text yourself.";
  }
  if (message.includes("RECOVERY_DRAFT_LENGTH")) {
    return `Write a message of up to ${APOLOGY_MAX} characters.`;
  }
  if (
    message.includes("RECOVERY_ALERT_NOT_FOUND") ||
    message.includes("REVIEW_REQUESTS_FORBIDDEN")
  ) {
    return "You don't have permission to do that.";
  }
  return "That didn't work. Please try again.";
}

/** The reviews card's switch. The database refuses "on" without a review link. */
export async function setReviewRequestsEnabled(
  restaurantId: string,
  _prevState: AutomationToggleState,
  formData: FormData,
): Promise<AutomationToggleState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const rpc = auth.context.supabase.rpc.bind(
    auth.context.supabase,
  ) as unknown as Rpc;
  const { error } = await rpc("set_review_requests_enabled", {
    p_restaurant_id: restaurantId,
    p_enabled: formData.get("enabled") === "true",
  });
  if (error) return { error: friendly(error.message) };

  revalidatePath("/dashboard/automations");
  return { success: true };
}

/** One tap: a fresh AI draft of the apology, saved on the alert for the owner to edit. */
export async function redraftRecoveryApology(
  restaurantId: string,
  alertId: string,
): Promise<RecoveryActionResult> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { ok: false, error: auth.error };
  // Admin Phase 6: Tableside can switch a restaurant's AI tools off.
  if (!(await isAiFeatureAllowed(restaurantId, "owner_tools"))) {
    return { ok: false, error: switchedOffMessage("owner_tools") };
  }
  const supabase = auth.context.supabase;
  const from = supabase.from.bind(supabase) as unknown as (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{
          data: Record<string, unknown> | null;
          error: unknown;
        }>;
      };
    };
  };

  // Read under RLS: an alert at a restaurant this person doesn't manage
  // simply isn't there.
  const { data: alert } = await from("guest_recovery_alerts")
    .select(
      "id, restaurant_id, rating, guest_id, order_id, status, draft_count",
    )
    .eq("id", alertId)
    .maybeSingle();
  if (!alert || alert.restaurant_id !== restaurantId) {
    return { ok: false, error: "That alert couldn't be found." };
  }
  if (alert.status !== "open") {
    return { ok: false, error: friendly("RECOVERY_ALERT_CLOSED") };
  }
  if (Number(alert.draft_count) >= 5) {
    return { ok: false, error: friendly("RECOVERY_DRAFT_LIMIT") };
  }
  const [{ data: guest }, { data: feedback }, { data: restaurant }] =
    await Promise.all([
      from("guests")
        .select("name")
        .eq("id", String(alert.guest_id))
        .maybeSingle(),
      from("order_feedback")
        .select("comment")
        .eq("order_id", String(alert.order_id))
        .maybeSingle(),
      from("restaurants").select("name").eq("id", restaurantId).maybeSingle(),
    ]);

  const draft = await draftApology(
    {
      restaurantName: String(restaurant?.name ?? "our restaurant"),
      guestName: String(guest?.name ?? ""),
      rating: Number(alert.rating),
      comment: (feedback?.comment as string | null) ?? null,
    },
    { restaurantId },
  );

  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;
  const { error } = await rpc("save_recovery_alert_draft", {
    p_alert_id: alertId,
    p_draft: draft.text,
    p_source: draft.source,
  });
  if (error) return { ok: false, error: friendly(error.message) };

  revalidatePath("/dashboard/automations");
  return { ok: true, draft: draft.text, source: draft.source };
}

/**
 * The owner presses Send. The only way an apology reaches a guest: the
 * owner's own words (edited draft or not), claimed once per visit by
 * claim_recovery_apology(), sent, then recorded. When the guest's held
 * review ask is still waiting, it rides along — the same ask everyone
 * gets.
 */
export async function sendRecoveryApology(
  restaurantId: string,
  alertId: string,
  message: string,
): Promise<RecoveryActionResult> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { ok: false, error: auth.error };

  const config = emailConfig();
  if (!config) {
    return {
      ok: false,
      error:
        "Email isn't set up on this server (RESEND_API_KEY), so nothing can be sent yet.",
    };
  }
  const text = normalizeApologyText(message);
  if (!text || text.length > APOLOGY_MAX) {
    return { ok: false, error: friendly("RECOVERY_DRAFT_LENGTH") };
  }

  const rpc = auth.context.supabase.rpc.bind(
    auth.context.supabase,
  ) as unknown as Rpc;
  const claimed = await rpc("claim_recovery_apology", {
    p_alert_id: alertId,
    p_message: text,
  });
  if (claimed.error)
    return { ok: false, error: friendly(claimed.error.message) };
  const row = (Array.isArray(claimed.data) ? claimed.data[0] : null) as {
    send_id: string;
    guest_email: string;
    guest_name: string;
    restaurant_name: string;
    review_url: string | null;
  } | null;
  if (!row) return { ok: false, error: friendly("") };

  // The guest's way out (20261209090000), read under the owner's RLS.
  const token = await guestTokenForAlert(auth.context.supabase, alertId);
  const links = token ? unsubscribeLinks(config.appUrl, token) : null;
  const result = await sendWithResend({
    apiKey: config.apiKey,
    from: config.from,
    to: row.guest_email,
    message: renderRecoveryApology({
      restaurantName: row.restaurant_name,
      guestName: row.guest_name,
      message: text,
      reviewUrl: row.review_url,
      unsubscribeUrl: links?.pageUrl ?? null,
    }),
    headers: links?.headers,
    // A double-click claims nothing twice (the database refuses); a retry
    // after a failure with different words is a different email.
    idempotencyKey: `recovery-apology:${row.send_id}:${createHash("sha256")
      .update(text)
      .digest("hex")
      .slice(0, 16)}`,
  });

  await rpc("finish_recovery_apology", {
    p_send_id: row.send_id,
    p_ok: result.ok,
    p_review_link_included: row.review_url !== null,
    p_provider_message_id: result.ok ? result.id : null,
    p_error: result.ok ? null : result.error,
  });

  revalidatePath("/dashboard/automations");
  if (!result.ok) {
    return {
      ok: false,
      error: "The email couldn't be sent. Please try again in a minute.",
    };
  }
  return { ok: true };
}

async function guestTokenForAlert(
  supabase: unknown,
  alertId: string,
): Promise<string | null> {
  type One = {
    select: (c: string) => {
      eq: (
        k: string,
        v: string,
      ) => {
        maybeSingle: () => Promise<{ data: Record<string, unknown> | null }>;
      };
    };
  };
  const from = (supabase as { from: (t: string) => One }).from.bind(
    supabase,
  ) as (t: string) => One;
  const { data: alert } = await from("guest_recovery_alerts")
    .select("guest_id")
    .eq("id", alertId)
    .maybeSingle();
  if (!alert?.guest_id) return null;
  const { data: guest } = await from("guests")
    .select("unsubscribe_token")
    .eq("id", String(alert.guest_id))
    .maybeSingle();
  return typeof guest?.unsubscribe_token === "string"
    ? guest.unsubscribe_token
    : null;
}

/** No apology needed: the alert closes and the guest's held review ask goes out on the next sweep. */
export async function dismissRecoveryAlert(
  restaurantId: string,
  alertId: string,
): Promise<RecoveryActionResult> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { ok: false, error: auth.error };
  const rpc = auth.context.supabase.rpc.bind(
    auth.context.supabase,
  ) as unknown as Rpc;
  const { error } = await rpc("dismiss_recovery_alert", {
    p_alert_id: alertId,
  });
  if (error) return { ok: false, error: friendly(error.message) };
  revalidatePath("/dashboard/automations");
  return { ok: true };
}
