"use server";

import { z } from "zod";
import { revalidatePath } from "next/cache";
import { isValidKitchenDelay } from "@/lib/kitchen/delay-core";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { toFriendlyError } from "@/lib/errors/database-error";
import { emptyToUndefined, toBoolean, toNumber } from "@/lib/forms/form-data";
import {
  aiPersonaSchema,
  operationalSettingsSchema,
  pickupSettingsSchema,
  restaurantProfileSchema,
} from "./schema";

export interface SettingsFormState {
  error?: string;
  success?: boolean;
  fieldErrors?: Record<string, string[] | undefined>;
}

export async function updateRestaurantProfile(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const parsed = restaurantProfileSchema.safeParse({
    name: formData.get("name"),
    description: emptyToUndefined(formData.get("description")),
    phone: emptyToUndefined(formData.get("phone")),
    address: emptyToUndefined(formData.get("address")),
    city: emptyToUndefined(formData.get("city")),
    state: emptyToUndefined(formData.get("state")),
    postalCode: emptyToUndefined(formData.get("postalCode")),
    country: formData.get("country"),
    timezone: formData.get("timezone"),
    currency: formData.get("currency"),
    taxRate: toNumber(formData.get("taxRate"), Number.NaN),
    serviceCharge: toNumber(formData.get("serviceCharge"), Number.NaN),
    gstin: emptyToUndefined(formData.get("gstin")),
    gstInclusive: toBoolean(formData.get("gstInclusive")),
  });

  if (!parsed.success)
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  const { error } = await auth.context.supabase
    .from("restaurants")
    .update({
      name: parsed.data.name,
      description: parsed.data.description ?? null,
      phone: parsed.data.phone ?? null,
      address: parsed.data.address ?? null,
      city: parsed.data.city ?? null,
      state: parsed.data.state ?? null,
      postal_code: parsed.data.postalCode ?? null,
      country: parsed.data.country,
      timezone: parsed.data.timezone,
      currency: parsed.data.currency,
      tax_rate: parsed.data.taxRate,
      service_charge: parsed.data.serviceCharge,
      gstin: parsed.data.gstin ?? null,
      gst_inclusive: parsed.data.gstInclusive,
    })
    .eq("id", restaurantId);

  if (error) return { error: toFriendlyError(error, "restaurant") };

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard");
  return { success: true };
}

/**
 * Owner-only: switch the restaurant between basic mode (QR menu, AI
 * waiter and kitchen; guests pay at the counter) and full mode (online
 * payments, POS, Settle up, reports). The write goes through the
 * set_basic_mode RPC — the billing-columns guard trigger refuses direct
 * authenticated updates by design, and the RPC is the one deliberate door:
 * it checks ownership itself and moves nothing else (billing_exempt stays
 * platform-set, so a mode flip never starts a charge).
 */
export async function updateBasicMode(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, ["owner"]);
  if (!auth.ok) return { error: auth.error };

  const { error } = await auth.context.supabase.rpc("set_basic_mode", {
    p_restaurant_id: restaurantId,
    p_basic_mode: toBoolean(formData.get("basicMode")),
  });

  if (error) return { error: toFriendlyError(error, "restaurant") };

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard");
  revalidatePath("/dashboard/payments");
  return { success: true };
}

export async function updateOperationalSettings(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const parsed = operationalSettingsSchema.safeParse({
    acceptingOrders: toBoolean(formData.get("acceptingOrders")),
    allowCustomerNotes: toBoolean(formData.get("allowCustomerNotes")),
    allowAiRecommendations: toBoolean(formData.get("allowAiRecommendations")),
    allowUpselling: toBoolean(formData.get("allowUpselling")),
    maxOrderItems: toNumber(formData.get("maxOrderItems"), Number.NaN),
  });

  if (!parsed.success)
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  const { error } = await auth.context.supabase
    .from("restaurant_settings")
    .update({
      accepting_orders: parsed.data.acceptingOrders,
      allow_customer_notes: parsed.data.allowCustomerNotes,
      allow_ai_recommendations: parsed.data.allowAiRecommendations,
      allow_upselling: parsed.data.allowUpselling,
      max_order_items: parsed.data.maxOrderItems,
    })
    .eq("restaurant_id", restaurantId);

  if (error) return { error: toFriendlyError(error, "settings") };

  revalidatePath("/dashboard/settings");
  return { success: true };
}

/**
 * The AI waiter's tone and the owner's note (phase D). A separate action
 * from updateOperationalSettings so saving one card cannot silently
 * overwrite what someone else just changed in the other.
 */
export async function updateAiPersona(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const parsed = aiPersonaSchema.safeParse({
    tone: formData.get("tone"),
    instructions: emptyToUndefined(formData.get("instructions")),
  });

  if (!parsed.success)
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  // database.types.ts predates 20260927090000, so the new columns are not
  // in the generated Update type. Cast confined to this one call.
  const { error } = await auth.context.supabase
    .from("restaurant_settings")
    .update({
      ai_tone: parsed.data.tone,
      ai_instructions: parsed.data.instructions,
    } as never)
    .eq("restaurant_id", restaurantId);

  if (error) return { error: toFriendlyError(error, "settings") };

  revalidatePath("/dashboard/settings");
  return { success: true };
}

/** Pickup slot rules (20261022090000). Owners and managers, like every operational setting. */
export async function updatePickupSettings(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const parsed = pickupSettingsSchema.safeParse({
    slotMinutes: toNumber(formData.get("slotMinutes")),
    slotCapacity: toNumber(formData.get("slotCapacity")),
    leadMinutes: toNumber(formData.get("leadMinutes")),
  });

  if (!parsed.success)
    return { fieldErrors: z.flattenError(parsed.error).fieldErrors };

  // database.types.ts predates 20261022090000.
  const { error } = await auth.context.supabase
    .from("restaurant_settings")
    .update({
      pickup_slot_minutes: parsed.data.slotMinutes,
      pickup_slot_capacity: parsed.data.slotCapacity,
      pickup_lead_minutes: parsed.data.leadMinutes,
    } as never)
    .eq("restaurant_id", restaurantId);

  if (error) return { error: toFriendlyError(error, "settings") };

  revalidatePath("/dashboard/settings");
  return { success: true };
}

/**
 * The signing-in owner's own email preferences (phase F). Owners only, since
 * only owners receive these emails; set_my_email_preferences() writes the
 * caller's own membership row and nobody else's.
 */
export async function updateEmailPreferences(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, ["owner"]);
  if (!auth.ok) return { error: auth.error };

  // database.types.ts predates 20260929090000.
  const rpc = auth.context.supabase.rpc.bind(
    auth.context.supabase,
  ) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ error: { message: string } | null }>;
  const { error } = await rpc("set_my_email_preferences", {
    target_restaurant_id: restaurantId,
    p_daily_summary: toBoolean(formData.get("emailDailySummary")),
    p_payment_alerts: toBoolean(formData.get("emailPaymentAlerts")),
  });

  if (error)
    return { error: "Couldn't save your email settings. Please try again." };

  // Growth Suite A3's alert has its own setter (20261205090000), so the
  // phase F function's signature stays as it was.
  const guestAlerts = await rpc("set_my_guest_alert_email", {
    target_restaurant_id: restaurantId,
    p_enabled: toBoolean(formData.get("emailGuestAlerts")),
  });
  if (guestAlerts.error)
    return { error: "Couldn't save your email settings. Please try again." };

  const weeklyDigest = await rpc("set_my_weekly_digest_email", {
    target_restaurant_id: restaurantId,
    p_enabled: toBoolean(formData.get("emailWeeklyDigest")),
  });
  if (weeklyDigest.error)
    return { error: "Couldn't save your email settings. Please try again." };

  revalidatePath("/dashboard/settings");
  return { success: true };
}

/** Kitchen-delay alerts (20261207090000). Owners and managers; the database checks the range too. */
export async function updateKitchenDelay(
  restaurantId: string,
  _prevState: SettingsFormState,
  formData: FormData,
): Promise<SettingsFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  // Blank is not "off": off is a deliberate 0.
  const minutes = toNumber(formData.get("kitchenDelayMinutes"), Number.NaN);
  if (!isValidKitchenDelay(minutes)) {
    return {
      fieldErrors: {
        kitchenDelayMinutes: [
          "Enter a whole number of minutes from 5 to 180, or 0 to turn alerts off.",
        ],
      },
    };
  }

  // kitchen_delay_minutes postdates database.types.ts.
  const { error } = await auth.context.supabase
    .from("restaurant_settings")
    .update({ kitchen_delay_minutes: minutes } as never)
    .eq("restaurant_id", restaurantId);
  if (error) return { error: toFriendlyError(error, "settings") };

  revalidatePath("/dashboard/settings");
  revalidatePath("/dashboard/kitchen");
  return { success: true };
}
