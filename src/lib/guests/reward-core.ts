/**
 * Welcome reward & loyalty points (Growth Suite A2): the pure half —
 * code shape, the discount rule, the points rule. No `server-only`, per
 * the extract-the-core convention (capture-core.ts): these are the
 * rules that move money, so they are testable without a database.
 *
 * The database re-expresses the same rules in SQL (issue_welcome_
 * reward(), apply_reward_code(), submit_order() and the points block
 * of transition_order_status() in 20261204090000) and is authoritative
 * at order time; this layer exists so the cart can show the guest the
 * truth before they submit, and so the rules have one readable home.
 */

/** The shape issue_welcome_reward() mints: 10 characters from a 30-symbol alphabet — no 0, 1, I, L, O or U, so a code survives being read aloud and typed back. */
export const REWARD_CODE_PATTERN = /^[A-HJKMNP-TV-Z2-9]{10}$/;

/**
 * What a diner typed, as the code the database holds: codes are shown
 * in capitals and typed back however the phone keyboard felt like it.
 * Anything that isn't the shape after tidying returns null — the apply
 * form says "check the code" rather than sending a hopeless lookup
 * (which would also spend one of the session's throttled attempts).
 */
export function normalizeRewardCodeInput(raw: string): string | null {
  const tidied = raw.trim().toUpperCase().replace(/[\s-]/g, "");
  return REWARD_CODE_PATTERN.test(tidied) ? tidied : null;
}

export type RewardKind = "dish" | "category_cap";

/** The offer a code carries, as snapshotted on the code row at issuance. */
export interface RewardOffer {
  kind: RewardKind;
  /** The free dish (kind = 'dish'). */
  menuItemId: string | null;
  /** The eligible category (kind = 'category_cap'). */
  categoryId: string | null;
  /** The most the reward takes off (kind = 'category_cap'). */
  capAmount: number | null;
}

/** One cart line, reduced to what the discount rule reads. */
export interface RewardLine {
  cartItemId: string;
  menuItemId: string;
  categoryId: string;
  /** One unit's full price: the dish plus its per-unit modifiers. */
  unitPrice: number;
}

export interface RewardDiscount {
  cartItemId: string;
  /** What comes off that line (and the subtotal) — one unit, or the cap. */
  amount: number;
}

/**
 * The discount rule, stated once: the reward covers ONE unit of the
 * priciest eligible line — the named dish, or any dish in the named
 * category up to the cap. Null when nothing in the cart is eligible:
 * submit_order() refuses with REWARD_NO_ELIGIBLE_ITEM in that case, and
 * the cart shows why before it comes to that.
 */
export function pickRewardDiscount(
  lines: RewardLine[],
  offer: RewardOffer,
): RewardDiscount | null {
  let best: RewardDiscount | null = null;
  for (const line of lines) {
    const eligible =
      offer.kind === "dish"
        ? line.menuItemId === offer.menuItemId
        : line.categoryId === offer.categoryId;
    if (!eligible) continue;
    const amount =
      offer.kind === "dish"
        ? line.unitPrice
        : Math.min(line.unitPrice, offer.capAmount ?? 0);
    if (amount > 0 && (best === null || amount > best.amount)) {
      best = { cartItemId: line.cartItemId, amount };
    }
  }
  return best;
}

/**
 * Points for one served order: the rate per whole dollar of the order
 * total, floored — a fractional point is not a thing a guest can hold,
 * and rounding up would pay points on money that was never spent.
 */
export function pointsForTotal(total: number, perDollar: number): number {
  if (!(total > 0) || !(perDollar > 0)) return 0;
  return Math.floor(total * perDollar);
}

/** "Dec 18" for an expiry timestamp — the day a code stops working. */
export function rewardExpiryLabel(expiresAt: string): string {
  const date = new Date(expiresAt);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString("en-US", {
    month: "short",
    day: "numeric",
  });
}
