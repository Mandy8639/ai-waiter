import "server-only";

import { createClient } from "@/lib/supabase/server";
import { rewardEmailConfigured } from "./reward-email";
import type { RewardKind, RewardOffer } from "./reward-core";

/**
 * Reads for the welcome reward (Growth Suite A2, 20261204090000). The
 * codes/points tables and the new settings columns postdate
 * database.types.ts, so the queries go through the same untyped cast
 * capture-queries.ts uses; RLS (owner/manager on both tables) is the
 * boundary regardless.
 */

type Rpc = (
  fn: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>;

export interface DinerRewardState {
  points: number;
  /** The live code waiting for this guest, if any. */
  code: string | null;
  codeExpiresAt: string | null;
  codeRewardLabel: string | null;
  /** The code riding on this sitting's cart right now, if any. */
  attachedCode: string | null;
  attachedRewardLabel: string | null;
  /** The attached code's offer, for pricing its discount in the cart. */
  attachedOffer: RewardOffer | null;
}

/**
 * For the diner's own pages: their points, their code, their cart's
 * code. Null for anyone without an active session. Any error reads as
 * "no reward state": a menu or a cart never breaks over loyalty.
 */
export async function getDinerRewardState(): Promise<DinerRewardState | null> {
  const supabase = await createClient();
  const { data, error } = await (supabase.rpc.bind(supabase) as unknown as Rpc)(
    "guest_reward_state",
  );
  if (error || !Array.isArray(data) || !data[0]) return null;
  const row = data[0] as {
    points: number | null;
    code: string | null;
    code_expires_at: string | null;
    code_reward_label: string | null;
    attached_code: string | null;
    attached_reward_label: string | null;
    attached_reward_kind: RewardKind | null;
    attached_menu_item_id: string | null;
    attached_category_id: string | null;
    attached_cap_amount: number | string | null;
  };
  return {
    points: row.points ?? 0,
    code: row.code,
    codeExpiresAt: row.code_expires_at,
    codeRewardLabel: row.code_reward_label,
    attachedCode: row.attached_code,
    attachedRewardLabel: row.attached_reward_label,
    attachedOffer: row.attached_code
      ? {
          kind: row.attached_reward_kind ?? "dish",
          menuItemId: row.attached_menu_item_id,
          categoryId: row.attached_category_id,
          capAmount:
            row.attached_cap_amount != null
              ? Number(row.attached_cap_amount)
              : null,
        }
      : null,
  };
}

export interface GuestRewardStats {
  rewardsEnabled: boolean;
  kind: RewardKind;
  menuItemId: string | null;
  categoryId: string | null;
  capAmount: number | null;
  pointsPerDollar: number;
  codesIssued: number;
  codesRedeemed: number;
  pointsGiven: number;
  /** True when the chosen reward can actually be issued (dish picked and served, or category + cap set). */
  configured: boolean;
  /** Whether this server can email codes (RESEND_API_KEY set). */
  emailConfigured: boolean;
}

/**
 * The Automations hub's numbers for the rewards card, read from the
 * code and point-event rows themselves under RLS, so the counts can
 * never disagree with what the database would say.
 */
export async function getGuestRewardStats(
  restaurantId: string,
): Promise<GuestRewardStats> {
  const supabase = await createClient();
  const from = supabase.from.bind(supabase) as unknown as (table: string) => {
    select: (
      columns: string,
      options?: { count: string; head: boolean },
    ) => {
      eq: (
        column: string,
        value: string,
      ) => Promise<{
        data: Record<string, unknown>[] | null;
        count: number | null;
        error: unknown;
      }>;
    };
  };

  type CountResult = { count: number | null; error: unknown };
  type CountChain = {
    eq: (column: string, value: string) => CountChain;
    then: Promise<CountResult>["then"];
  };
  const countFrom = supabase.from.bind(supabase) as unknown as (
    table: string,
  ) => {
    select: (
      columns: string,
      options?: { count: string; head: boolean },
    ) => CountChain;
  };
  const countCodes = (status?: string) => {
    const base = countFrom("guest_reward_codes")
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantId);
    return status ? base.eq("status", status) : base;
  };

  const [settingsResult, issuedResult, redeemedResult, pointsResult] =
    await Promise.all([
      from("restaurant_settings")
        .select(
          "guest_rewards_enabled, welcome_reward_kind, welcome_reward_menu_item_id, welcome_reward_category_id, welcome_reward_cap_amount, loyalty_points_per_dollar",
        )
        .eq("restaurant_id", restaurantId),
      countCodes(),
      countCodes("redeemed"),
      from("guest_point_events")
        .select("points")
        .eq("restaurant_id", restaurantId),
    ]);

  const settings = settingsResult.data?.[0] ?? {};
  const kind = (settings.welcome_reward_kind as RewardKind) ?? "dish";
  const menuItemId =
    (settings.welcome_reward_menu_item_id as string | null) ?? null;
  const categoryId =
    (settings.welcome_reward_category_id as string | null) ?? null;
  const capAmount =
    settings.welcome_reward_cap_amount != null
      ? Number(settings.welcome_reward_cap_amount)
      : null;

  const pointsGiven = (pointsResult.data ?? []).reduce(
    (sum, row) => sum + Number(row.points ?? 0),
    0,
  );

  return {
    rewardsEnabled: (settings.guest_rewards_enabled as boolean) ?? false,
    kind,
    menuItemId,
    categoryId,
    capAmount,
    pointsPerDollar: Number(settings.loyalty_points_per_dollar ?? 1),
    codesIssued: issuedResult.count ?? 0,
    codesRedeemed: redeemedResult.count ?? 0,
    pointsGiven,
    configured:
      kind === "dish"
        ? menuItemId !== null
        : categoryId !== null && capAmount !== null,
    emailConfigured: rewardEmailConfigured(),
  };
}

export interface RewardMenuOption {
  id: string;
  name: string;
}

export interface RewardMenuOptions {
  dishes: Array<RewardMenuOption & { price: number }>;
  categories: RewardMenuOption[];
  currency: string;
}

/** The pickers on the rewards card: this restaurant's dishes and categories, in menu order. */
export async function getRewardMenuOptions(
  restaurantId: string,
): Promise<RewardMenuOptions> {
  const supabase = await createClient();
  const [items, categories, restaurant] = await Promise.all([
    supabase
      .from("menu_items")
      .select("id, name, price")
      .eq("restaurant_id", restaurantId)
      .order("display_order", { ascending: true }),
    supabase
      .from("categories")
      .select("id, name")
      .eq("restaurant_id", restaurantId)
      .order("display_order", { ascending: true }),
    supabase
      .from("restaurants")
      .select("currency")
      .eq("id", restaurantId)
      .maybeSingle(),
  ]);
  return {
    dishes: (items.data ?? []).map((item) => ({
      id: item.id,
      name: item.name,
      price: Number(item.price),
    })),
    categories: (categories.data ?? []).map((category) => ({
      id: category.id,
      name: category.name,
    })),
    currency: restaurant.data?.currency ?? "USD",
  };
}
