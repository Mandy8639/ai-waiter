"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { parseGuestCapture } from "./capture-core";
import { sendWelcomeRewardEmail } from "./reward-email";

/**
 * Guest capture (Growth Suite A1, 20261203090000). Every rule — whose
 * restaurant, whether capture is on, the per-table throttle, the merge —
 * lives in capture_guest() and is tested against Postgres in
 * tests/integration/db/guest-capture.test.ts. This file checks the shape
 * and turns error codes into sentences, the feedback/actions.ts shape.
 *
 * Since A2 (20261204090000), a successful capture also asks
 * issue_welcome_reward() for the guest's code and, when the code is
 * fresh and the guest ticked the email box, emails them their copy.
 * Neither step can fail the capture: the details are saved either way,
 * and the code is on the guest's screen before any email is attempted.
 */

export interface GuestCaptureActionResult {
  ok: boolean;
  error?: string;
  /** The guest's welcome code, when the restaurant's reward is configured and on. */
  reward?: {
    code: string;
    expiresAt: string;
    rewardLabel: string;
    emailed: boolean;
  } | null;
}

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

function friendly(message: string): string {
  if (message.includes("GUEST_CAPTURE_NO_SESSION")) {
    return "This offer is for guests seated at a table — scan the code on your table to join.";
  }
  if (message.includes("GUEST_CAPTURE_DISABLED")) {
    return "This restaurant isn't running this offer right now.";
  }
  if (message.includes("GUEST_CAPTURE_RATE_LIMITED")) {
    return "Lots of guests are joining at once — please try again in a few minutes.";
  }
  return "Couldn't save that. Please try again.";
}

/**
 * A diner leaves their details for a free appetizer next visit. The
 * restaurant is never an input: capture_guest() derives it from the
 * caller's own customer session, so there is nothing here to aim at
 * another restaurant.
 */
export async function submitGuestCapture(input: {
  name: string;
  phone: string;
  email: string;
  birthdayMonth: string;
  birthdayDay: string;
  smsConsent: boolean;
  emailConsent: boolean;
  /** For the emailed code's menu link; the capture itself never needs it. */
  restaurantSlug?: string;
}): Promise<GuestCaptureActionResult> {
  const parsed = parseGuestCapture({
    name: input.name,
    phone: input.phone,
    email: input.email,
    birthdayMonth:
      input.birthdayMonth === "" ? undefined : Number(input.birthdayMonth),
    birthdayDay:
      input.birthdayDay === "" ? undefined : Number(input.birthdayDay),
    smsConsent: input.smsConsent,
    emailConsent: input.emailConsent,
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };

  const supabase = await createClient();
  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;
  const { error } = await rpc("capture_guest", {
    p_name: parsed.value.name,
    p_phone_e164: parsed.value.phoneE164,
    p_email: parsed.value.email,
    p_birthday_md: parsed.value.birthdayMd,
    p_sms_consent: parsed.value.smsConsent,
    p_email_consent: parsed.value.emailConsent,
  });
  if (error) return { ok: false, error: friendly(error.message) };

  // The code the capture promised. Issuance is idempotent per guest
  // (issue_welcome_reward hands back the live code), so a re-capture
  // in a later sitting shows the same code again rather than minting
  // a second one. Best-effort throughout: no row (rewards off or not
  // configured) or an error simply means no code on this card.
  let reward: GuestCaptureActionResult["reward"] = null;
  try {
    const { data } = await rpc("issue_welcome_reward", {});
    const row = Array.isArray(data) ? data[0] : null;
    if (row) {
      const issued = row as {
        code: string;
        expires_at: string;
        reward_label: string;
        guest_email: string | null;
        email_consent: boolean;
        restaurant_name: string;
        freshly_issued: boolean;
      };
      let emailed = false;
      if (
        issued.freshly_issued &&
        issued.guest_email &&
        issued.email_consent &&
        input.restaurantSlug
      ) {
        // The guest's own unsubscribe link (20261209090000); their own
        // session is what entitles this request to it.
        const { data: token } = await rpc("my_guest_unsubscribe_token", {});
        const sent = await sendWelcomeRewardEmail({
          to: issued.guest_email,
          guestName: parsed.value.name,
          restaurantName: issued.restaurant_name,
          restaurantSlug: input.restaurantSlug,
          code: issued.code,
          rewardLabel: issued.reward_label,
          expiresAt: issued.expires_at,
          unsubscribeToken: typeof token === "string" ? token : null,
        });
        emailed = sent.sent;
      }
      reward = {
        code: issued.code,
        expiresAt: issued.expires_at,
        rewardLabel: issued.reward_label,
        emailed,
      };
    }
  } catch {
    reward = null;
  }

  return { ok: true, reward };
}

export interface AutomationToggleState {
  error?: string;
  success?: boolean;
}

/**
 * The Automations hub's switch for guest capture. Writes the same
 * restaurant_settings row the operational settings use (the column
 * postdates database.types.ts, hence the cast — the wifi/reviews
 * pattern); capture_guest() enforces it, so turning this off stops the
 * offer everywhere, not just on the menu page.
 */
export async function setGuestCaptureEnabled(
  restaurantId: string,
  _prevState: AutomationToggleState,
  formData: FormData,
): Promise<AutomationToggleState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const enabled = formData.get("enabled") === "true";

  const from = auth.context.supabase.from.bind(
    auth.context.supabase,
  ) as unknown as (table: string) => {
    update: (values: Record<string, unknown>) => {
      eq: (
        column: string,
        value: string,
      ) => Promise<{ error: { message: string } | null }>;
    };
  };
  const { error } = await from("restaurant_settings")
    .update({ guest_capture_enabled: enabled })
    .eq("restaurant_id", restaurantId);
  if (error) {
    return { error: "That switch couldn't be saved. Please try again." };
  }

  revalidatePath("/dashboard/automations");
  return { success: true };
}
