import { toMinorUnits } from "@/lib/payments/money";

/**
 * A Tableside payment turned into Razorpay's Create Payment Link
 * request. Pure and unit-tested (tests/unit/razorpay-checkout-core.test.ts);
 * checkout.ts and api.ts do the I/O.
 *
 * Deliberately unlike the Square builder: a Payment Link carries one
 * amount, not an itemised bill — the itemisation stays in Tableside
 * (the diner's receipt page), and Razorpay's hosted page shows the
 * total, the restaurant's name from its own Razorpay account, and the
 * payment methods the account offers, UPI first. What the diner pays
 * is still decided in the database (start_order_payment /
 * start_tab_payment froze it on the payment row); this only describes
 * that total to Razorpay, in paise.
 *
 * No platform fee is added here or anywhere on this path: the money
 * moves on the restaurant's own Razorpay account and settles to its
 * own bank. Tableside's revenue is the subscription.
 */

export interface RazorpayPaymentLinkRequest {
  /** Minor units (paise for INR) — the payment row's frozen total, tip included. */
  amount: number;
  currency: string;
  accept_partial: false;
  /** The Tableside payment id: unique per link, and how the webhook's link id is matched back. */
  reference_id: string;
  description: string;
  /** Tableside already has the diner's attention in the browser; no SMS/email chase. */
  notify: { sms: false; email: false };
  reminder_enable: false;
  callback_url: string;
  callback_method: "get";
}

export function buildPaymentLinkRequest(input: {
  paymentId: string;
  /** order_payments.total_amount — what the database said to charge. */
  totalAmount: string | number;
  currency: string;
  restaurantName: string;
  callbackUrl: string;
}): RazorpayPaymentLinkRequest {
  return {
    amount: toMinorUnits(input.totalAmount, input.currency),
    currency: input.currency.toUpperCase(),
    accept_partial: false,
    reference_id: input.paymentId,
    description: `Your order at ${input.restaurantName}`,
    notify: { sms: false, email: false },
    reminder_enable: false,
    callback_url: input.callbackUrl,
    callback_method: "get",
  };
}

export class PaymentLinkResponseError extends Error {}

/**
 * What Razorpay answered, reduced to what settlement needs. Anything
 * else in the body is Razorpay's business, not Tableside's.
 */
export function parsePaymentLinkResponse(body: unknown): {
  id: string;
  url: string;
} {
  const link = body as { id?: unknown; short_url?: unknown } | null;
  if (
    !link ||
    typeof link.id !== "string" ||
    link.id === "" ||
    typeof link.short_url !== "string" ||
    link.short_url === ""
  ) {
    throw new PaymentLinkResponseError(
      "Razorpay didn't return a usable payment link.",
    );
  }
  return { id: link.id, url: link.short_url };
}
