import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Razorpay webhook rules, pure and unit-tested
 * (tests/unit/razorpay-webhook-core.test.ts). The route
 * (src/app/api/webhooks/razorpay/[restaurantId]/route.ts) does the I/O.
 *
 * Razorpay signs each delivery with HMAC-SHA256 over the raw body,
 * keyed with the webhook secret chosen when the webhook was created
 * in the restaurant's Razorpay settings, hex-encoded in the
 * `x-razorpay-signature` header. The secret is per-restaurant here —
 * each restaurant has its own Razorpay account — so the route loads
 * it from the connection before it can check anything.
 */
export function verifyRazorpaySignature(args: {
  body: string;
  signature: string | null;
  webhookSecret: string;
}): boolean {
  if (!args.signature || !args.webhookSecret) return false;
  const expected = createHmac("sha256", args.webhookSecret)
    .update(args.body)
    .digest("hex");
  const a = Buffer.from(expected);
  const b = Buffer.from(args.signature);
  return a.length === b.length && timingSafeEqual(a, b);
}

export type RazorpayWebhookEvent =
  | {
      kind: "link_paid";
      paymentLinkId: string;
      paymentId: string;
      amountMinorUnits: number;
      currency: string;
      /** Razorpay's method string (upi, card, netbanking, wallet, …); settlement records upi vs card. */
      method: string;
    }
  | {
      kind: "link_closed";
      paymentLinkId: string;
      status: "expired" | "cancelled";
    }
  | {
      kind: "refund_processed";
      refundId: string;
      paymentId: string;
      amountMinorUnits: number;
    }
  | {
      kind: "refund_failed";
      refundId: string;
      paymentId: string;
    };

interface RazorpayEntity {
  id?: unknown;
  amount?: unknown;
  currency?: unknown;
  method?: unknown;
  payment_id?: unknown;
}

/**
 * The events this endpoint acts on, or null for anything else, which
 * the route acknowledges and ignores. A Razorpay webhook sits on the
 * restaurant's whole account, so most traffic (payments the restaurant
 * took outside Tableside, other event types) is none of Tableside's
 * business.
 *
 * Settlement hangs off payment_link.paid alone: it is the one event
 * that carries both the link id (what Tableside attached) and the
 * payment that paid it. payment.captured also fires for these
 * payments but names no link, so it is deliberately not a second
 * settle trigger — settle_razorpay_payment is idempotent, and one
 * trigger is easier to reason about than two.
 */
export function razorpayEventFrom(event: unknown): RazorpayWebhookEvent | null {
  const e = (event ?? {}) as {
    event?: string;
    payload?: {
      payment_link?: { entity?: RazorpayEntity };
      payment?: { entity?: RazorpayEntity };
      refund?: { entity?: RazorpayEntity };
    };
  };
  const nonEmpty = (v: unknown): v is string =>
    typeof v === "string" && v !== "";
  const positiveInt = (v: unknown): v is number =>
    typeof v === "number" && Number.isInteger(v) && v > 0;

  if (e.event === "payment_link.paid") {
    const link = e.payload?.payment_link?.entity;
    const payment = e.payload?.payment?.entity;
    if (
      !link ||
      !payment ||
      !nonEmpty(link.id) ||
      !nonEmpty(payment.id) ||
      !positiveInt(payment.amount) ||
      !nonEmpty(payment.currency)
    ) {
      return null;
    }
    return {
      kind: "link_paid",
      paymentLinkId: link.id,
      paymentId: payment.id,
      amountMinorUnits: payment.amount,
      currency: payment.currency,
      method: typeof payment.method === "string" ? payment.method : "",
    };
  }

  if (
    e.event === "payment_link.expired" ||
    e.event === "payment_link.cancelled"
  ) {
    const link = e.payload?.payment_link?.entity;
    if (!link || !nonEmpty(link.id)) return null;
    return {
      kind: "link_closed",
      paymentLinkId: link.id,
      status: e.event === "payment_link.expired" ? "expired" : "cancelled",
    };
  }

  if (e.event === "refund.processed") {
    const refund = e.payload?.refund?.entity;
    if (
      !refund ||
      !nonEmpty(refund.id) ||
      !nonEmpty(refund.payment_id) ||
      !positiveInt(refund.amount)
    ) {
      return null;
    }
    return {
      kind: "refund_processed",
      refundId: refund.id,
      paymentId: refund.payment_id,
      amountMinorUnits: refund.amount,
    };
  }

  if (e.event === "refund.failed") {
    const refund = e.payload?.refund?.entity;
    if (!refund || !nonEmpty(refund.id) || !nonEmpty(refund.payment_id)) {
      return null;
    }
    return {
      kind: "refund_failed",
      refundId: refund.id,
      paymentId: refund.payment_id,
    };
  }

  return null;
}
