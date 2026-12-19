"use server";

import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { createClient } from "@/lib/supabase/server";
import { getStripe, isStripeConfigured } from "./stripe";
import { toMinorUnits } from "./money";
import { parsePaymentError } from "./errors";
import { parseTip } from "./tip";
import { reportError } from "@/lib/observability/report";
import { openSquareCheckout } from "@/lib/pos/square/checkout";
import { openRazorpayCheckout } from "./razorpay/checkout";

/**
 * Card payment for an order, via Stripe Checkout (hosted).
 *
 * Three properties matter more than anything else here, and each is
 * enforced somewhere it cannot be skipped:
 *
 *  1. The diner never names the price. `start_order_payment()` reads the
 *     amount from the order itself; the only number this action sends is
 *     the tip, which that function also validates. Nothing in this file
 *     accepts an amount from the browser.
 *
 *  2. The charge is DIRECT on the restaurant's connected account, via the
 *     `stripeAccount` request option. Money never touches a platform
 *     balance, so this platform is not a money transmitter — the reason
 *     phase 1 shaped the account the way it did.
 *
 *  3. Returning from Checkout proves nothing. The return URL is just a URL
 *     the diner can visit, share, or replay, so this action never marks
 *     anything paid. Only the signed webhook does, through a function
 *     granted to service_role alone.
 */

export interface CheckoutState {
  error?: string;
}

interface StartPaymentRow {
  payment_id: string;
  amount: string;
  tip_amount: string;
  total_amount: string;
  currency: string;
  /** NULL when the restaurant takes cards through Square. */
  stripe_account_id: string | null;
  /** Who takes this payment, named by start_order_payment (20261214090000). */
  provider: "stripe" | "square" | "razorpay";
}

/** Absolute origin for Stripe's return URLs, derived from the live request. */
async function appOrigin(): Promise<string> {
  const h = await headers();
  const host = h.get("x-forwarded-host") ?? h.get("host");
  const proto = h.get("x-forwarded-proto") ?? "https";
  return `${proto}://${host}`;
}

export async function startOrderCheckout(
  orderId: string,
  restaurantSlug: string,
  _prevState: CheckoutState,
  formData: FormData,
): Promise<CheckoutState> {
  const supabase = await createClient();

  // The tip cap depends on the currency (see tip.ts), and an order's
  // currency is its restaurant's — read it before parsing the tip. A
  // miss falls back to the dollar cap rather than blocking the payment;
  // start_order_payment remains the authority on the order itself.
  const { data: restaurant } = await supabase
    .from("restaurants")
    .select("currency")
    .eq("slug", restaurantSlug)
    .maybeSingle();
  const parsedTip = parseTip(
    formData.get("tip"),
    restaurant?.currency ?? "USD",
  );
  if (!parsedTip.ok) {
    return { error: parsedTip.message };
  }
  const tip = parsedTip.value;

  // Creates the pending payment row and hands back everything needed to
  // open a session — including the amount, which comes from the order.
  const { data, error } = await supabase.rpc("start_order_payment", {
    p_order_id: orderId,
    p_tip_amount: tip,
  });

  if (error) {
    // The database refused. This is the branch that stayed silent when
    // start_tab_payment() could not run at all — the diner saw a polite
    // sentence and nothing else was recorded anywhere.
    reportError(error, {
      scope: "payments.checkout.start",
      extra: { orderId, restaurantSlug },
    });
    return { error: parsePaymentError(error.message) };
  }

  const payment = (data as StartPaymentRow[] | null)?.[0];
  if (!payment) {
    return { error: "Couldn't start this payment. Please try again." };
  }

  // start_order_payment names the provider (20261214090000): same
  // payment row, same price, Square's hosted checkout instead of
  // Stripe's. It used to be inferred from a NULL Stripe account, which
  // could not tell a third provider apart from Square.
  if (payment.provider === "square") {
    const square = await openSquareCheckout({
      supabase,
      payment,
      redirectUrl: `${await appOrigin()}/r/${restaurantSlug}/order/${orderId}?paid=1`,
      scope: "payments.checkout.square",
    });
    if ("error" in square) return { error: square.error };
    // Outside any try: redirect() signals by throwing.
    redirect(square.url);
  }

  // An Indian restaurant on its own Razorpay account (20261215090000):
  // a Payment Link on that account, UPI first on Razorpay's hosted
  // page. No platform fee on this path — the money settles straight to
  // the restaurant's bank.
  if (payment.provider === "razorpay") {
    const razorpay = await openRazorpayCheckout({
      supabase,
      payment,
      redirectUrl: `${await appOrigin()}/r/${restaurantSlug}/order/${orderId}?paid=1`,
      scope: "payments.checkout.razorpay",
    });
    if ("error" in razorpay) return { error: razorpay.error };
    // Outside any try: redirect() signals by throwing.
    redirect(razorpay.url);
  }

  if (!isStripeConfigured()) {
    return { error: "Card payments aren't set up for this restaurant yet." };
  }

  // The provider is Stripe from here, and start_order_payment only
  // returns a Stripe payment once the account passed its readiness
  // check — so the account id is present. Name it rather than letting
  // the Stripe call be the thing that finds out otherwise.
  const stripeAccountId = payment.stripe_account_id;
  if (!stripeAccountId) {
    return { error: "Card payments aren't set up for this restaurant yet." };
  }

  // The platform's cut, resolved server-side from the payment's own
  // restaurant and plan. Deliberately computed on `amount` and NOT
  // `total_amount`: the tip belongs to the staff, and taking a percentage
  // of it would be the platform quietly helping itself to money a diner
  // meant for a waiter. Say so here rather than leaving it implicit in a
  // variable name.
  //
  // A failure to resolve the fee must never fail the checkout — a diner
  // paying for dinner is not the right person to absorb a billing problem.
  let applicationFeeMinorUnits = 0;
  try {
    const { data: feeData, error: feeError } = await supabase.rpc(
      "platform_fee_for_payment",
      {
        p_payment_id: payment.payment_id,
        p_amount_minor_units: toMinorUnits(payment.amount, payment.currency),
      },
    );
    if (feeError) throw feeError;
    applicationFeeMinorUnits = Number(feeData ?? 0);
  } catch (feeLookupError) {
    reportError(feeLookupError, {
      scope: "platform.fee.order",
      extra: { paymentId: payment.payment_id },
    });
  }

  const origin = await appOrigin();
  const orderUrl = `${origin}/r/${restaurantSlug}/order/${orderId}`;

  let checkoutUrl: string;
  try {
    const session = await getStripe().checkout.sessions.create(
      {
        mode: "payment",
        // One line item for the whole order rather than a copy of every
        // dish: the order is the source of truth for what was bought, and
        // duplicating the basket into Stripe would create a second version
        // of it that could disagree.
        line_items: [
          {
            quantity: 1,
            price_data: {
              currency: payment.currency.toLowerCase(),
              unit_amount: toMinorUnits(payment.amount, payment.currency),
              product_data: { name: "Your order" },
            },
          },
          ...(Number(payment.tip_amount) > 0
            ? [
                {
                  quantity: 1,
                  price_data: {
                    currency: payment.currency.toLowerCase(),
                    unit_amount: toMinorUnits(
                      payment.tip_amount,
                      payment.currency,
                    ),
                    product_data: { name: "Tip" },
                  },
                },
              ]
            : []),
        ],
        // Stripe ignores a zero here, and omitting it entirely on the
        // free-tier path keeps the created session identical to what it
        // was before this feature existed.
        ...(applicationFeeMinorUnits > 0
          ? {
              payment_intent_data: {
                application_fee_amount: applicationFeeMinorUnits,
              },
            }
          : {}),
        success_url: `${orderUrl}?paid=1`,
        cancel_url: `${orderUrl}?cancelled=1`,
        // Carried back on the webhook event so settlement never has to
        // guess which payment a session belongs to.
        client_reference_id: payment.payment_id,
        metadata: { payment_id: payment.payment_id, order_id: orderId },
      },
      {
        // A direct charge on the restaurant's own account. Without this
        // the money would land on the platform account, which is exactly
        // the arrangement this design exists to avoid.
        stripeAccount: stripeAccountId,
        // Stripe-side deduplication: a double-submitted form reuses the
        // same session instead of opening a second one against the same
        // payment row.
        idempotencyKey: `checkout:${payment.payment_id}`,
      },
    );

    if (!session.url) {
      return { error: "Stripe didn't return a payment page. Please retry." };
    }
    checkoutUrl = session.url;

    const { error: attachError } = await supabase.rpc(
      "attach_payment_checkout_session",
      { p_payment_id: payment.payment_id, p_checkout_session_id: session.id },
    );
    if (attachError) {
      // The session exists but this database cannot recognise it, so the
      // webhook would have nothing to settle. Better to refuse now than to
      // take a payment we cannot record.
      reportError(attachError, {
        scope: "payments.checkout.attach",
        extra: { orderId, paymentId: payment.payment_id },
      });
      return {
        error: "Couldn't start this payment safely. Please try again.",
      };
    }
  } catch (stripeError) {
    // Where the Accounts v1 rejection hid: every call failed and the only
    // symptom was this message.
    reportError(stripeError, {
      scope: "payments.checkout.stripe",
      extra: { orderId, paymentId: payment.payment_id },
    });
    return { error: "Couldn't reach Stripe. Please try again." };
  }

  // Outside the try: redirect() signals by throwing, and catching it here
  // would turn a successful checkout into an error message.
  redirect(checkoutUrl);
}
