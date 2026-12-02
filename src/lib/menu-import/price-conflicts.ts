/**
 * The same dish listed twice in one section at two different prices.
 *
 * Found on a real 249-dish import (2026-10-18): Chicken Tikka Masala came
 * back at $18 and $19 in the same section. Until then the reader quietly
 * kept the first and dropped the second, so the restaurant never saw that
 * the board disagreed with itself. Now both rows reach the review screen,
 * and neither can be added until a person decides which price is right
 * (untick one, fix a price, or rename one if they really are two dishes).
 *
 * Scoped to one section on purpose: "Chilli Paneer" as a $7 appetizer and
 * a $17 entree is two things the restaurant sells, not a conflict.
 *
 * commit_menu_import() applies the same rule, so this is the early
 * warning, not the safety property. The two must normalise names the same
 * way: trimmed, whitespace collapsed, lower-cased.
 */

export interface PriceConflictRow {
  id: string;
  categoryName: string;
  name: string;
  price: number | null;
  include: boolean;
}

function key(row: PriceConflictRow): string {
  const norm = (s: string) => s.trim().replace(/\s+/g, " ").toLowerCase();
  return `${norm(row.categoryName)}::${norm(row.name)}`;
}

/**
 * Row id → the other prices the same dish is listed at in its section.
 * Only included, priced rows count: an unticked row has been dealt with,
 * and an unpriced one is already blocked for its own reason.
 */
export function findPriceConflicts(
  rows: PriceConflictRow[],
): Map<string, number[]> {
  const groups = new Map<string, PriceConflictRow[]>();
  for (const row of rows) {
    if (!row.include || row.price === null) continue;
    const k = key(row);
    groups.set(k, [...(groups.get(k) ?? []), row]);
  }

  const conflicts = new Map<string, number[]>();
  for (const group of groups.values()) {
    const prices = new Set(group.map((r) => r.price as number));
    if (prices.size < 2) continue;
    for (const row of group) {
      conflicts.set(
        row.id,
        [...prices].filter((p) => p !== row.price).sort((a, b) => a - b),
      );
    }
  }
  return conflicts;
}

/** A dish already on the restaurant's menu, for findMenuMatches(). */
export interface ExistingDish {
  categoryName: string;
  name: string;
  price: number;
}

export interface MenuMatch {
  /** The price the menu already has for this dish (the first, if several). */
  existingPrice: number;
  /** The imported row's price matches it. */
  samePrice: boolean;
}

/**
 * Row id → the dish already on the menu under the same section and name.
 *
 * The second half of the duplicate-price problem: an import that reads a
 * dish the menu already has adds a SECOND copy (commit_menu_import()
 * allows it, with a "-2" slug — sometimes a restaurant does mean it). At
 * a different price that's the same disagreement as two prices on one
 * board, just across time, and nobody saw it. Flagged on the review
 * screen — not blocked, since re-importing a section on purpose is
 * legitimate — so a person decides: untick to keep the menu as it is.
 * Matched the same way as findPriceConflicts(): section and name,
 * trimmed, whitespace collapsed, lower-cased. Included rows only.
 */
export function findMenuMatches(
  rows: PriceConflictRow[],
  existing: ExistingDish[],
): Map<string, MenuMatch> {
  const onMenu = new Map<string, number>();
  for (const dish of existing) {
    const k = key({
      id: "",
      categoryName: dish.categoryName,
      name: dish.name,
      price: dish.price,
      include: true,
    });
    if (!onMenu.has(k)) onMenu.set(k, dish.price);
  }
  const matches = new Map<string, MenuMatch>();
  for (const row of rows) {
    if (!row.include) continue;
    const existingPrice = onMenu.get(key(row));
    if (existingPrice === undefined) continue;
    matches.set(row.id, {
      existingPrice,
      samePrice: row.price !== null && row.price === existingPrice,
    });
  }
  return matches;
}
