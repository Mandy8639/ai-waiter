import "server-only";
import { createClient } from "@/lib/supabase/server";
import { getPublicMenus } from "@/lib/menus/queries";
import { onNowFilter } from "@/lib/menus/core";
import { pickRewardDiscount, type RewardOffer } from "@/lib/guests/reward-core";
import { gstSplit, taxForSubtotal } from "@/lib/orders/gst";

export interface CartLineModifier {
  id: string;
  name: string;
  priceAdjustment: number;
}

export interface CartLine {
  id: string;
  menuItemId: string;
  /** The dish's category, for reward eligibility; null when the dish is gone. */
  categoryId: string | null;
  menuItemName: string;
  menuItemImageUrl: string | null;
  quantity: number;
  unitPrice: number;
  modifiersPrice: number;
  lineTotal: number;
  modifiers: CartLineModifier[];
  /** How this diner asked for THIS line to be cooked, or null for as-normal. */
  spicePreference: string | null;
  /** This line's free-text kitchen request, or null. */
  notes: string | null;
  /** False if the menu item has gone unavailable since this was added — see docs/database.md#menu-availability-revalidation. */
  stillAvailable: boolean;
}

/** A welcome-reward code attached to this cart (Growth Suite A2), priced for display. */
export interface CartReward {
  code: string;
  rewardLabel: string;
  /** What will come off at submit; 0 while nothing in the cart is eligible. */
  discount: number;
  /** False when the code is attached but no line in the cart is one it covers. */
  eligible: boolean;
}

export interface CartSummary {
  lines: CartLine[];
  subtotal: number;
  taxRate: number;
  taxAmount: number;
  total: number;
  hasUnavailableItems: boolean;
  /** Display-only: submit_order() re-prices the reward authoritatively. */
  reward: CartReward | null;
  /** True when the restaurant prices GST-inclusive: the tax is inside the subtotal, not added to it (orders/gst.ts). */
  taxInclusive: boolean;
  /** The CGST/SGST halves of taxAmount for an Indian restaurant, else null. */
  gstSplit: { cgst: number; sgst: number } | null;
}

/** Lightweight count for the persistent cart badge — avoids the full joined read on every page. */
export async function getCartItemCount(
  customerSessionId: string,
): Promise<number> {
  const supabase = await createClient();

  const { data: cart } = await supabase
    .from("carts")
    .select("id")
    .eq("customer_session_id", customerSessionId)
    .maybeSingle();

  if (!cart) return 0;

  const { data: items } = await supabase
    .from("cart_items")
    .select("quantity")
    .eq("cart_id", cart.id);
  return (items ?? []).reduce((sum, item) => sum + item.quantity, 0);
}

/**
 * Reads the customer's own cart (RLS-scoped, never trusts a client-passed
 * cart id) with a fresh live join to menu_items for name/image/current
 * availability — this is the "next cart mutation/revalidation must detect
 * this" requirement for items that went unavailable after being added.
 */
export async function getCart(
  restaurantId: string,
  customerSessionId: string,
): Promise<CartSummary> {
  const supabase = await createClient();

  const { data: cart } = await supabase
    .from("carts")
    .select("id")
    .eq("customer_session_id", customerSessionId)
    .maybeSingle();

  const empty: CartSummary = {
    lines: [],
    subtotal: 0,
    taxRate: 0,
    taxAmount: 0,
    total: 0,
    hasUnavailableItems: false,
    reward: null,
    taxInclusive: false,
    gstSplit: null,
  };

  const { data: restaurant } = await supabase
    .from("restaurants")
    .select("tax_rate, country, gst_inclusive")
    .eq("id", restaurantId)
    .maybeSingle();
  const taxRate = restaurant ? Number(restaurant.tax_rate) : 0;
  const taxInclusive = restaurant?.gst_inclusive ?? false;
  const isIndia = restaurant?.country === "IN";

  if (!cart) return { ...empty, taxRate, taxInclusive };

  const { data: items } = await supabase
    .from("cart_items")
    .select(
      "id, menu_item_id, quantity, unit_price, modifiers_price, line_total, spice_preference, notes",
    )
    .eq("cart_id", cart.id)
    .order("created_at", { ascending: true });

  if (!items || items.length === 0) return { ...empty, taxRate, taxInclusive };

  const menuInfo = await getLineMenuInfo(
    restaurantId,
    items.map((i) => i.menu_item_id),
    supabase,
  );

  const itemIds = items.map((i) => i.id);
  const { data: modifiers } =
    itemIds.length > 0
      ? await supabase
          .from("cart_item_modifiers")
          .select("id, cart_item_id, name, price_adjustment")
          .in("cart_item_id", itemIds)
      : {
          data: [] as {
            id: string;
            cart_item_id: string;
            name: string;
            price_adjustment: number;
          }[],
        };

  const modifiersByCartItemId = new Map<string, CartLineModifier[]>();
  for (const modifier of modifiers ?? []) {
    const list = modifiersByCartItemId.get(modifier.cart_item_id) ?? [];
    list.push({
      id: modifier.id,
      name: modifier.name,
      priceAdjustment: Number(modifier.price_adjustment),
    });
    modifiersByCartItemId.set(modifier.cart_item_id, list);
  }

  const lines: CartLine[] = items.map((item) => {
    const info = menuInfo.get(item.menu_item_id);
    return {
      id: item.id,
      menuItemId: item.menu_item_id,
      categoryId: info?.categoryId ?? null,
      menuItemName: info?.name ?? "Item no longer available",
      menuItemImageUrl: info?.imageUrl ?? null,
      quantity: item.quantity,
      unitPrice: Number(item.unit_price),
      modifiersPrice: Number(item.modifiers_price),
      lineTotal: Number(item.line_total),
      modifiers: modifiersByCartItemId.get(item.id) ?? [],
      spicePreference: item.spice_preference,
      notes: item.notes,
      stillAvailable: info?.stillAvailable ?? false,
    };
  });

  const subtotal = lines.reduce((sum, line) => sum + line.lineTotal, 0);
  // Mirrors submit_order(): exclusive tax rounds and adds on top;
  // GST-inclusive tax is extracted and the total stays the subtotal.
  const { taxAmount, total } = taxForSubtotal(subtotal, taxRate, taxInclusive);
  const hasUnavailableItems = lines.some((line) => !line.stillAvailable);

  // Growth Suite A2: a welcome code riding on this cart, priced with
  // the same rule submit_order() applies (reward-core.ts) so what the
  // guest sees here is what the order will say. The database remains
  // authoritative: it re-validates and re-prices at submit, against
  // live menu prices rather than these snapshots.
  const reward = await getCartReward(supabase, lines);

  return {
    lines,
    subtotal,
    taxRate,
    taxAmount,
    total,
    hasUnavailableItems,
    reward,
    taxInclusive,
    gstSplit: isIndia && taxAmount > 0 ? gstSplit(taxAmount) : null,
  };
}

type RewardRpc = (fn: string) => Promise<{ data: unknown; error: unknown }>;

async function getCartReward(
  supabase: Awaited<ReturnType<typeof createClient>>,
  lines: CartLine[],
): Promise<CartReward | null> {
  const { data, error } = await (
    supabase.rpc.bind(supabase) as unknown as RewardRpc
  )("guest_reward_state");
  if (error || !Array.isArray(data) || !data[0]) return null;
  const row = data[0] as {
    attached_code: string | null;
    attached_reward_label: string | null;
    attached_reward_kind: "dish" | "category_cap" | null;
    attached_menu_item_id: string | null;
    attached_category_id: string | null;
    attached_cap_amount: number | string | null;
  };
  if (!row.attached_code) return null;

  const offer: RewardOffer = {
    kind: row.attached_reward_kind ?? "dish",
    menuItemId: row.attached_menu_item_id,
    categoryId: row.attached_category_id,
    capAmount:
      row.attached_cap_amount != null ? Number(row.attached_cap_amount) : null,
  };
  const picked = pickRewardDiscount(
    lines
      .filter((line) => line.stillAvailable)
      .map((line) => ({
        cartItemId: line.id,
        menuItemId: line.menuItemId,
        categoryId: line.categoryId ?? "",
        unitPrice: line.unitPrice + line.modifiersPrice,
      })),
    offer,
  );
  return {
    code: row.attached_code,
    rewardLabel: row.attached_reward_label ?? "Welcome reward",
    discount: picked?.amount ?? 0,
    eligible: picked !== null,
  };
}

export interface LineMenuInfo {
  name: string;
  imageUrl: string | null;
  categoryId: string;
  /** Off the menu right now counts as unavailable: the order would be refused (ORDER_ITEM_NOT_SERVED_NOW), so the cart says so first. */
  stillAvailable: boolean;
}

/**
 * Name, photo and current availability for the dishes in a cart, read
 * fresh — shared by the diner's own cart and the table's shared one
 * (src/lib/table-groups/queries.ts).
 */
export async function getLineMenuInfo(
  restaurantId: string,
  menuItemIds: string[],
  supabase: Awaited<ReturnType<typeof createClient>>,
): Promise<Map<string, LineMenuInfo>> {
  const ids = [...new Set(menuItemIds)];
  if (ids.length === 0) return new Map();
  const [{ data: menuItems }, menusResult] = await Promise.all([
    supabase
      .from("menu_items")
      .select("id, name, image_url, is_available, category_id")
      .in("id", ids),
    // Phase L: a dish added while its menu was on may not be served now.
    getPublicMenus(restaurantId, supabase),
  ]);
  const onNow = onNowFilter(menusResult);
  return new Map(
    (menuItems ?? []).map((m) => [
      m.id,
      {
        name: m.name,
        imageUrl: m.image_url,
        categoryId: m.category_id,
        stillAvailable: m.is_available && (!onNow || onNow.has(m.category_id)),
      },
    ]),
  );
}
