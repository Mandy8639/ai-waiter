/**
 * Razorpay refund shapes, pure and unit-tested
 * (tests/unit/razorpay-refund-core.test.ts); refunds.ts and
 * double-charge.ts do the I/O.
 *
 * Razorpay's refund API takes no idempotency key — Stripe keys a
 * refund on our row id and Square does the same, Razorpay does not.
 * The substitute: our row's id travels as the refund's `receipt`
 * (and in its notes), and before creating a refund the caller lists
 * the payment's refunds and reuses one already carrying that receipt.
 * A crash between creating and recording then heals on the retry
 * instead of refunding twice.
 */

export interface RazorpayRefundRequest {
  /** Minor units (paise for INR). Always explicit: start_refund() decided the amount. */
  amount: number;
  speed: "normal";
  /** Our refund row's id (or the payment-conflict id for a double charge). */
  receipt: string;
  notes: { tableside_refund_id: string; reason?: string };
}

export function buildRazorpayRefund(input: {
  /** The Tableside record this refund belongs to — its id becomes the receipt. */
  receipt: string;
  amountMinorUnits: number;
  reason?: string;
}): RazorpayRefundRequest {
  return {
    amount: input.amountMinorUnits,
    speed: "normal",
    receipt: input.receipt,
    notes: {
      tableside_refund_id: input.receipt,
      ...(input.reason ? { reason: input.reason.slice(0, 200) } : {}),
    },
  };
}

export interface RazorpayRefund {
  id: string;
  /** Razorpay's words: pending, processed, failed. */
  status: string;
  amountMinorUnits: number;
  receipt: string | null;
  notes: Record<string, string> | null;
}

export class RefundResponseError extends Error {}

function refundFrom(entity: unknown): RazorpayRefund | null {
  const r = entity as {
    id?: unknown;
    status?: unknown;
    amount?: unknown;
    receipt?: unknown;
    notes?: unknown;
  } | null;
  if (
    !r ||
    typeof r.id !== "string" ||
    r.id === "" ||
    typeof r.status !== "string" ||
    typeof r.amount !== "number"
  ) {
    return null;
  }
  return {
    id: r.id,
    status: r.status,
    amountMinorUnits: r.amount,
    receipt: typeof r.receipt === "string" ? r.receipt : null,
    notes:
      r.notes && typeof r.notes === "object"
        ? (r.notes as Record<string, string>)
        : null,
  };
}

export function parseRazorpayRefund(body: unknown): RazorpayRefund {
  const refund = refundFrom(body);
  if (!refund) {
    throw new RefundResponseError("Razorpay didn't return a usable refund.");
  }
  return refund;
}

/** The list endpoint wraps refunds in `items`; unusable entries are skipped, never half-read. */
export function parseRazorpayRefundList(body: unknown): RazorpayRefund[] {
  const items = (body as { items?: unknown } | null)?.items;
  if (!Array.isArray(items)) return [];
  return items
    .map((item) => refundFrom(item))
    .filter((r): r is RazorpayRefund => r !== null);
}

/**
 * The refund an earlier attempt already created for this Tableside
 * record, if one exists: receipt (or the notes copy of it) matches,
 * and it didn't fail. A failed one is not reused — a retry should
 * genuinely try again.
 */
export function findReceiptRefund(
  refunds: RazorpayRefund[],
  receipt: string,
): RazorpayRefund | null {
  return (
    refunds.find(
      (r) =>
        r.status !== "failed" &&
        (r.receipt === receipt || r.notes?.tableside_refund_id === receipt),
    ) ?? null
  );
}
