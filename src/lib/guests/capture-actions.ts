"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { parseGuestCapture } from "./capture-core";

/**
 * Guest capture (Growth Suite A1, 20261203090000). Every rule — whose
 * restaurant, whether capture is on, the per-table throttle, the merge —
 * lives in capture_guest() and is tested against Postgres in
 * tests/integration/db/guest-capture.test.ts. This file checks the shape
 * and turns error codes into sentences, the feedback/actions.ts shape.
 */

export interface GuestCaptureActionResult {
  ok: boolean;
  error?: string;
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
  const { error } = await (supabase.rpc.bind(supabase) as unknown as Rpc)(
    "capture_guest",
    {
      p_name: parsed.value.name,
      p_phone_e164: parsed.value.phoneE164,
      p_email: parsed.value.email,
      p_birthday_md: parsed.value.birthdayMd,
      p_sms_consent: parsed.value.smsConsent,
      p_email_consent: parsed.value.emailConsent,
    },
  );
  if (error) return { ok: false, error: friendly(error.message) };

  return { ok: true };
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
