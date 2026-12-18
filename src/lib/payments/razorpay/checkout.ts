import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { toMinorUnits } from "@/lib/payments/money";
import { reportError } from "@/lib/observability/report";
import {
  RazorpayError,
  createPaymentLink,
  razorpayPaymentContext,
} from "./api";
import { buildPaymentLinkRequest } from "./checkout-core";

/**
 * Opens Razorpay's hosted checkout (a Payment Link) for a payment the
 * diner has just started — src/lib/payments/checkout.ts and
 * tab-checkout.ts call this when the restaurant's card provider is
 * Razorpay. Returns the URL to send the diner to, or a message they
 * can act on.
 *
 * Like the Stripe and Square paths, nothing here marks anything paid.
 * Coming back from Razorpay proves nothing; only Razorpay's signed
 * webhook settles (through settle_razorpay_payment).
 *
 * No platform fee is computed or attached: the charge runs on the
 * restaurant's own Razorpay account and settles to its own bank, and
 * Tableside's revenue on this rail is the subscription, not a cut.
 */
export async function openRazorpayCheckout(args: {
  /** The diner's own client: the attach goes through their ownership checks. */
  supabase: unknown;
  payment: {
    payment_id: string;
    amount: string;
    tip_amount: string;
    total_amount: string;
    currency: string;
  };
  redirectUrl: string;
  scope: string;
}): Promise<{ url: string } | { error: string }> {
  const supabase = args.supabase as SupabaseClient;
  const { payment } = args;
  const fail = (e: unknown, message: string) => {
    reportError(e, {
      scope: args.scope,
      extra: {
        paymentId: payment.payment_id,
        detail:
          e instanceof RazorpayError
            ? e.detail
            : e instanceof Error
              ? e.message
              : undefined,
      },
    });
    return { error: message };
  };

  let context;
  try {
    context = await razorpayPaymentContext(payment.payment_id);
  } catch (e) {
    return fail(
      e,
      e instanceof RazorpayError ? e.message : "Couldn't start this payment.",
    );
  }
  // A checkout already open for this payment (the diner went back, or
  // double-tapped): send them to the same one.
  if (context.existingCheckoutUrl) return { url: context.existingCheckoutUrl };

  // The total is re-read from the database by the context, not trusted
  // from the caller's copy of the row: what Razorpay is about to charge
  // must be what the database froze, to the paise.
  if (
    context.currency !== payment.currency ||
    Number(context.totalAmount) !== Number(payment.total_amount)
  ) {
    return fail(
      new Error("Payment total changed between start and checkout."),
      "Couldn't prepare your bill. Please ask your server.",
    );
  }

  const request = buildPaymentLinkRequest({
    paymentId: payment.payment_id,
    totalAmount: context.totalAmount,
    currency: context.currency,
    restaurantName: context.restaurantName,
    callbackUrl: args.redirectUrl,
  });
  if (request.amount !== toMinorUnits(payment.total_amount, payment.currency)) {
    return fail(
      new Error("Payment Link total differs from the payment total."),
      "Couldn't prepare your bill. Please ask your server.",
    );
  }

  let link;
  try {
    link = await createPaymentLink(context, request);
  } catch (e) {
    return fail(
      e,
      e instanceof RazorpayError
        ? e.message
        : "Couldn't reach Razorpay. Please try again.",
    );
  }

  // Record which Payment Link this checkout created; the webhook
  // settles on it. If this can't be recorded, the payment could never
  // be settled, so refuse now rather than take money we can't match.
  const { error: attachError } = await supabase.rpc(
    "attach_razorpay_payment_link",
    {
      p_payment_id: payment.payment_id,
      p_payment_link_id: link.id,
      p_checkout_url: link.url,
    },
  );
  if (attachError)
    return fail(
      attachError,
      "Couldn't start this payment safely. Please try again.",
    );

  return { url: link.url };
}
