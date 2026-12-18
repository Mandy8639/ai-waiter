import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/observability/report";
import { refundDoubleCharge } from "@/lib/payments/double-charge";
import {
  RazorpayError,
  razorpayWebhookSecret,
} from "@/lib/payments/razorpay/api";
import {
  razorpayEventFrom,
  verifyRazorpaySignature,
} from "@/lib/payments/razorpay/webhook-core";

/**
 * Razorpay's webhook endpoint: the only place a Razorpay payment
 * becomes 'succeeded', the counterpart of the Stripe and Square
 * webhook routes, under the same rules:
 * - The signature is checked over the raw body before anything is
 *   acted on. The secret is the restaurant's own (each restaurant has
 *   its own Razorpay account), so the URL carries the restaurant id
 *   and the secret is looked up first — identifying the account is
 *   not trusting the caller.
 * - The admin client is used because a webhook comes from Razorpay,
 *   not a signed-in person; the functions it calls are executable by
 *   service_role only.
 * - Settlement is idempotent in the database, so no event-claim table
 *   is needed.
 * - Anything this endpoint can't act on is acknowledged with 200: a
 *   500 would make Razorpay retry forever for an event that will
 *   never apply. Only a database failure earns a 500, because a
 *   redelivery can fix that.
 *
 * The webhook sits on the restaurant's whole Razorpay account, so
 * events about payments Tableside never started are normal traffic
 * here: the settle and refund functions answer 'unknown' for them
 * and nothing is recorded.
 *
 * The diner's browser also comes back from Razorpay, to `?paid=1`,
 * but that is only a URL anyone can type; it refreshes the page and
 * proves nothing.
 */
export const dynamic = "force-dynamic";

type Context = { params: Promise<{ restaurantId: string }> };

export async function POST(request: Request, { params }: Context) {
  const { restaurantId } = await params;

  let webhookSecret: string | null;
  try {
    webhookSecret = await razorpayWebhookSecret(restaurantId);
  } catch (e) {
    reportError(e, {
      scope: "razorpay.webhook.connection",
      extra: {
        restaurantId,
        detail: e instanceof RazorpayError ? e.detail : undefined,
      },
    });
    return NextResponse.json(
      { error: "could not read connection" },
      { status: 500 },
    );
  }
  if (!webhookSecret) {
    return NextResponse.json({ error: "unknown restaurant" }, { status: 404 });
  }

  const body = await request.text();
  if (
    !verifyRazorpaySignature({
      body,
      signature: request.headers.get("x-razorpay-signature"),
      webhookSecret,
    })
  ) {
    // Reported because a wrong webhook secret looks exactly like
    // this, and it would silently stop every Razorpay payment from
    // settling.
    reportError(new Error("Razorpay webhook signature rejected"), {
      scope: "razorpay.webhook.signature",
      extra: { restaurantId },
    });
    return NextResponse.json({ error: "invalid signature" }, { status: 400 });
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(body);
  } catch {
    return NextResponse.json({ received: true, ignored: "unparseable" });
  }

  const event = razorpayEventFrom(parsed);
  if (!event) return NextResponse.json({ received: true, ignored: true });

  const admin = createAdminClient();

  if (event.kind === "link_paid") {
    const { data, error } = await admin.rpc(
      // database.types.ts predates 20261215090000.
      "settle_razorpay_payment" as never,
      {
        p_payment_link_id: event.paymentLinkId,
        p_razorpay_payment_id: event.paymentId,
        p_total_minor_units: event.amountMinorUnits,
        p_currency: event.currency,
        p_method: event.method,
      } as never,
    );
    if (error) {
      // A database failure is worth a retry: Razorpay redelivers on non-2xx.
      reportError(error, {
        scope: "razorpay.webhook.settle",
        extra: { paymentLinkId: event.paymentLinkId, restaurantId },
      });
      return NextResponse.json(
        { error: "could not apply event" },
        { status: 500 },
      );
    }

    const result = String(data);
    if (result === "mismatch") {
      // Razorpay says a different amount was paid than Tableside asked
      // for. Never settle that silently; a person needs to look.
      reportError(new Error("Razorpay payment amount doesn't match the bill"), {
        scope: "razorpay.webhook.mismatch",
        extra: {
          paymentLinkId: event.paymentLinkId,
          razorpayPaymentId: event.paymentId,
          totalMinorUnits: event.amountMinorUnits,
          currency: event.currency,
          restaurantId,
        },
      });
    }
    // Paid after the bill was settled another way: refunded, and shown
    // to the restaurant on Settle up (20261120090000).
    if (result === "double_paid") {
      await refundDoubleCharge("razorpay", event.paymentId);
    }
    // 'unknown' is usually a Payment Link the restaurant created in
    // Razorpay itself, not through Tableside: nothing to do.
    return NextResponse.json({ received: true, result });
  }

  if (event.kind === "link_closed") {
    const { data, error } = await admin.rpc(
      "mark_razorpay_payment_failed" as never,
      {
        p_payment_link_id: event.paymentLinkId,
        p_status: event.status,
      } as never,
    );
    if (error) {
      reportError(error, {
        scope: "razorpay.webhook.mark_failed",
        extra: { paymentLinkId: event.paymentLinkId, restaurantId },
      });
      return NextResponse.json(
        { error: "could not apply event" },
        { status: 500 },
      );
    }
    return NextResponse.json({ received: true, result: String(data) });
  }

  if (event.kind === "refund_failed") {
    // A refund Tableside started has failed: settle its row so the
    // money it held against the payment is released. One it didn't
    // start moved no money and leaves nothing to record.
    const { data, error } = await admin.rpc(
      "mark_razorpay_refund_settled" as never,
      {
        p_razorpay_refund_id: event.refundId,
        p_status: "failed",
      } as never,
    );
    if (error) {
      reportError(error, {
        scope: "razorpay.webhook.refund_settle",
        extra: { razorpayRefundId: event.refundId, restaurantId },
      });
      return NextResponse.json(
        { error: "could not apply event" },
        { status: 500 },
      );
    }
    return NextResponse.json({
      received: true,
      result: data === true ? "settled" : "ignored",
    });
  }

  // refund_processed. Ours first: a refund Tableside started settles
  // its pending row. mark_razorpay_refund_settled answers false for a
  // refund it doesn't know — that one is the restaurant's own, made
  // in Razorpay's dashboard, and gets recorded below so Reports stay
  // true.
  const { data: settled, error: settleError } = await admin.rpc(
    "mark_razorpay_refund_settled" as never,
    {
      p_razorpay_refund_id: event.refundId,
      p_status: "succeeded",
    } as never,
  );
  if (settleError) {
    reportError(settleError, {
      scope: "razorpay.webhook.refund_settle",
      extra: { razorpayRefundId: event.refundId, restaurantId },
    });
    return NextResponse.json(
      { error: "could not apply event" },
      { status: 500 },
    );
  }
  if (settled === true) {
    return NextResponse.json({ received: true, result: "settled" });
  }

  const { data, error } = await admin.rpc(
    "record_external_razorpay_refund" as never,
    {
      p_razorpay_payment_id: event.paymentId,
      p_razorpay_refund_id: event.refundId,
      p_amount_minor_units: event.amountMinorUnits,
    } as never,
  );
  if (error) {
    reportError(error, {
      scope: "razorpay.webhook.external_refund",
      extra: { razorpayRefundId: event.refundId, restaurantId },
    });
    return NextResponse.json(
      { error: "could not apply event" },
      { status: 500 },
    );
  }
  const result = String(data);
  if (result === "exceeds") {
    // The refund is real at Razorpay but larger than what Tableside
    // has left on the payment (an overlap with a Tableside refund, or
    // a total that never matched). Nothing was recorded; a person
    // needs to reconcile it. Still 200 — a retry would say the same.
    reportError(
      new Error("External Razorpay refund exceeds the Tableside payment"),
      {
        scope: "razorpay.webhook.external_refund.exceeds",
        extra: {
          razorpayRefundId: event.refundId,
          razorpayPaymentId: event.paymentId,
          amountMinorUnits: event.amountMinorUnits,
          restaurantId,
        },
      },
    );
  }
  return NextResponse.json({ received: true, result });
}
