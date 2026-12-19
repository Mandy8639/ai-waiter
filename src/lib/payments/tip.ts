/**
 * Tip parsing, kept out of the "use server" module on purpose.
 *
 * A tip is the only number a diner supplies that ends up on a card charge,
 * so its validation is worth testing directly rather than only through a
 * server action. Following the codebase's extract-the-core convention: no
 * `server-only` import here, so a unit test can call it.
 */

import { minorUnitDigits } from "./money";

/** A mistyped tip is the likeliest way to be charged an unintended amount. */
export const TIP_MAX = 500;

/**
 * The tip cap for a currency, in its major units.
 *
 * TIP_MAX was written for dollars and applied to every currency, which
 * quietly made it a ₹500 ceiling in India (a large group bill cannot be
 * tipped past it) and a ¥500 ceiling in Japan (about $3). The cap exists
 * to catch a typo — an extra zero — not to judge generosity, so it
 * scales with what the currency's units are worth: INR gets a cap in
 * the same spirit as the dollar one, and zero-decimal currencies (where
 * 500 units is small money) get a proportionally larger number.
 * Three-decimal currencies fall back to TIP_MAX: orders cannot hold
 * them anyway (see money.ts), so the branch is unreachable in practice.
 */
export function tipMaxFor(currency: string): number {
  const code = currency.toUpperCase();
  if (code === "INR") return 10_000;
  try {
    if (minorUnitDigits(code) === 0) return 50_000;
  } catch {
    // Unsupported (three-decimal) currency — the default applies.
  }
  return TIP_MAX;
}

/** Matches what numeric(10,2) can actually hold: at most two decimal places. */
const TIP_PATTERN = /^\d+(\.\d{1,2})?$/;

export type TipResult =
  { ok: true; value: number } | { ok: false; message: string };

export function parseTip(raw: unknown, currency: string = "USD"): TipResult {
  if (raw === null || raw === undefined) return { ok: true, value: 0 };

  const text = String(raw).trim();
  if (text === "") return { ok: true, value: 0 };

  if (!TIP_PATTERN.test(text)) {
    // Rejects rather than rounds. Silently turning 4.567 into 4.57 would
    // charge a number the diner never typed.
    return { ok: false, message: "Enter a tip like 4 or 4.50." };
  }

  const cap = tipMaxFor(currency);
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0 || value > cap) {
    return { ok: false, message: `Tip must be between 0 and ${cap}.` };
  }

  return { ok: true, value };
}
