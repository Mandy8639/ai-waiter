"use server";

import { revalidatePath } from "next/cache";
import { createClient } from "@/lib/supabase/server";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { normalizePhoneToE164 } from "./capture-core";
import { normalizeRewardCodeInput } from "./reward-core";
import type { AutomationToggleState } from "./capture-actions";

/**
 * Welcome reward & loyalty points (Growth Suite A2, 20261204090000).
 * Every rule — whose cart, whose code, whether rewards are on, the
 * attempt throttle, the burn — lives in the database functions and is
 * tested against Postgres in tests/integration/db/guest-rewards.test.ts.
 * This file checks shapes and turns error codes into sentences, the
 * capture-actions.ts shape.
 */

type Rpc = (
  fn: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

export interface ApplyRewardResult {
  ok: boolean;
  error?: string;
  code?: string;
  rewardLabel?: string;
  expiresAt?: string;
}

function friendlyApplyError(message: string): string {
  if (message.includes("REWARD_NO_SESSION")) {
    return "This offer is for guests seated at a table — scan the code on your table first.";
  }
  if (message.includes("REWARD_TOO_MANY_ATTEMPTS")) {
    return "Too many tries — please wait a few minutes and try again.";
  }
  if (message.includes("REWARD_DISABLED")) {
    return "This restaurant isn't running the welcome reward right now.";
  }
  if (message.includes("REWARD_NOT_FOUND")) {
    return "That code and phone number don't match an offer here. Check both and try again.";
  }
  if (message.includes("REWARD_ALREADY_USED")) {
    return "That code has already been used — each code works once.";
  }
  if (message.includes("REWARD_EXPIRED")) {
    return "That code has expired. Codes work for 14 days.";
  }
  return "Couldn't apply that code. Please try again.";
}

/**
 * A diner attaches their welcome code to their cart. The code plus the
 * phone it was issued to — the phone identifies the guest, the code
 * proves the offer, and apply_reward_code() checks both against the
 * caller's own session's restaurant, so there is nothing here to aim
 * at another restaurant or another guest.
 */
export async function applyRewardCode(input: {
  code: string;
  phone: string;
}): Promise<ApplyRewardResult> {
  const code = normalizeRewardCodeInput(input.code);
  if (!code) {
    return {
      ok: false,
      error: "That code doesn't look complete — it's 10 letters and numbers.",
    };
  }
  const phoneE164 = normalizePhoneToE164(input.phone);
  if (!phoneE164) {
    return {
      ok: false,
      error:
        "Enter the phone number the code was given to, with the area code.",
    };
  }

  const supabase = await createClient();
  const rpc = supabase.rpc.bind(supabase) as unknown as Rpc;

  // The attempt is noted first, in its own call: a refusal inside
  // apply_reward_code() would roll the attempt back with it, so the
  // guessing cap could never accumulate (the Batch 8 signal pattern).
  const noted = await rpc("note_reward_code_attempt", {});
  if (noted.error) {
    return { ok: false, error: friendlyApplyError(noted.error.message) };
  }
  if (typeof noted.data === "number" && noted.data > 10) {
    return {
      ok: false,
      error: "Too many tries — please wait a few minutes and try again.",
    };
  }

  const { data, error } = await rpc("apply_reward_code", {
    p_code: code,
    p_phone_e164: phoneE164,
  });
  if (error) return { ok: false, error: friendlyApplyError(error.message) };

  const row = Array.isArray(data) ? data[0] : null;
  if (!row) return { ok: false, error: "Couldn't apply that code." };
  const applied = row as {
    code: string;
    reward_label: string;
    expires_at: string;
  };
  revalidatePath("/r/[restaurantSlug]/cart", "page");
  return {
    ok: true,
    code: applied.code,
    rewardLabel: applied.reward_label,
    expiresAt: applied.expires_at,
  };
}

/** The diner changes their mind: the code comes off the cart, unburned. */
export async function removeRewardCode(): Promise<{ ok: boolean }> {
  const supabase = await createClient();
  const { error } = await (supabase.rpc.bind(supabase) as unknown as Rpc)(
    "remove_reward_code",
  );
  if (!error) revalidatePath("/r/[restaurantSlug]/cart", "page");
  return { ok: !error };
}

// The owner's side -----------------------------------------------------------

/**
 * The Automations hub's switch for the whole rewards card. Writes the
 * same restaurant_settings row as the capture switch; the database
 * enforces it in issuance, application, submit and points, so off
 * means off everywhere at once.
 */
export async function setGuestRewardsEnabled(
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
    .update({ guest_rewards_enabled: enabled })
    .eq("restaurant_id", restaurantId);
  if (error) {
    return { error: "That switch couldn't be saved. Please try again." };
  }

  revalidatePath("/dashboard/automations");
  return { success: true };
}

export interface RewardSettingsState {
  error?: string;
  success?: boolean;
}

type SettingsFrom = (table: string) => {
  select: (columns: string) => {
    eq: (
      column: string,
      value: string,
    ) => {
      eq: (
        column: string,
        value: string,
      ) => {
        maybeSingle: () => Promise<{ data: { id: string } | null }>;
      };
      maybeSingle: () => Promise<{ data: { id: string } | null }>;
    };
  };
  update: (values: Record<string, unknown>) => {
    eq: (
      column: string,
      value: string,
    ) => Promise<{ error: { message: string } | null }>;
  };
};

/**
 * What the reward is (a dish, or a category up to a cap) and how fast
 * points accrue. The dish and category are checked against THIS
 * restaurant's own menu before they're saved — a settings row pointing
 * at another restaurant's dish would issue codes submit_order() then
 * refuses, which is a broken promise with extra steps.
 */
export async function saveGuestRewardSettings(
  restaurantId: string,
  _prevState: RewardSettingsState,
  formData: FormData,
): Promise<RewardSettingsState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const kind = String(formData.get("kind") ?? "");
  if (kind !== "dish" && kind !== "category_cap") {
    return { error: "Choose what the reward is." };
  }

  const values: Record<string, unknown> = {
    welcome_reward_kind: kind,
    welcome_reward_menu_item_id: null,
    welcome_reward_category_id: null,
    welcome_reward_cap_amount: null,
  };

  const from = auth.context.supabase.from.bind(
    auth.context.supabase,
  ) as unknown as SettingsFrom;

  if (kind === "dish") {
    const dishId = String(formData.get("dishId") ?? "");
    if (!dishId) return { error: "Pick the free dish." };
    const { data: dish } = await from("menu_items")
      .select("id")
      .eq("id", dishId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (!dish) return { error: "That dish isn't on your menu." };
    values.welcome_reward_menu_item_id = dishId;
  } else {
    const categoryId = String(formData.get("categoryId") ?? "");
    if (!categoryId) return { error: "Pick the category." };
    const { data: category } = await from("categories")
      .select("id")
      .eq("id", categoryId)
      .eq("restaurant_id", restaurantId)
      .maybeSingle();
    if (!category) return { error: "That category isn't on your menu." };
    const cap = Number(formData.get("capAmount"));
    if (!Number.isFinite(cap) || cap <= 0 || cap > 10000) {
      return { error: "Enter a cap above zero, like 12." };
    }
    values.welcome_reward_category_id = categoryId;
    values.welcome_reward_cap_amount = Math.round(cap * 100) / 100;
  }

  const rate = Number(formData.get("pointsPerDollar"));
  if (!Number.isFinite(rate) || rate < 0 || rate > 100) {
    return { error: "Points per dollar must be between 0 and 100." };
  }
  values.loyalty_points_per_dollar = rate;

  const { error } = await from("restaurant_settings")
    .update(values)
    .eq("restaurant_id", restaurantId);
  if (error) {
    return { error: "Those settings couldn't be saved. Please try again." };
  }

  revalidatePath("/dashboard/automations");
  return { success: true };
}
