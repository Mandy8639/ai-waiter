import "server-only";

import type { SupabaseClient } from "@supabase/supabase-js";
import { toMinorUnits } from "@/lib/payments/money";
import { reportError } from "@/lib/observability/report";
import {
  createRazorpayRefund,
  listRefundsForPayment,
  razorpayCredentialsFor,
} from "./api";
import { buildRazorpayRefund, findReceiptRefund } from "./refund-core";

/**
 * Refunds through Razorpay (20261218090000), for a refund
 * start_refund() has already recorded as pending. The shape mirrors
 * sendSquareRefund: ask the provider, then attach the provider's
 * refund id to our row. Razorpay settles most refunds after the fact,
 * so 'pending' is the normal answer here — the webhook
 * (mark_razorpay_refund_settled) finishes the row when Razorpay
 * reports the refund processed or failed.
 *
 * Razorpay takes no idempotency key, so before creating anything
 * this checks the payment's existing refunds for one carrying our
 * row id as its receipt (refund-core.ts) and reuses it: a retry
 * after a crash mid-flight can't refund twice.
 */

type Rpc = (
  fn: string,
  args: Record<string, unknown>,
) => Promise<{ data: unknown; error: { message: string } | null }>;

const rpcOf = (supabase: SupabaseClient) =>
  supabase.rpc.bind(supabase) as unknown as Rpc;

export type RazorpayRefundOutcome =
  | { ok: true; status: "succeeded" | "pending" | "failed" }
  | { ok: false; sent: boolean; error: string };

export async function sendRazorpayRefund(input: {
  supabase: SupabaseClient;
  restaurantId: string;
  refundId: string;
  razorpayPaymentId: string;
  amount: string | number;
  currency: string;
  reason: string;
}): Promise<RazorpayRefundOutcome> {
  const rpc = rpcOf(input.supabase);
  let razorpayRefundId: string;
  let razorpayStatus: string;
  try {
    const creds = await razorpayCredentialsFor(input.restaurantId);
    const existing = findReceiptRefund(
      await listRefundsForPayment(creds, input.razorpayPaymentId),
      input.refundId,
    );
    const refund =
      existing ??
      (await createRazorpayRefund(
        creds,
        input.razorpayPaymentId,
        buildRazorpayRefund({
          receipt: input.refundId,
          amountMinorUnits: toMinorUnits(String(input.amount), input.currency),
          reason: input.reason,
        }),
      ));
    razorpayRefundId = refund.id;
    razorpayStatus = refund.status;
  } catch (error) {
    reportError(error, {
      scope: "payments.refund.razorpay",
      extra: { refundId: input.refundId },
    });
    // Razorpay refused or was unreachable: release what the pending
    // row held, so a retry isn't blocked by money that never moved.
    await rpc("cancel_pending_refund", { p_refund_id: input.refundId });
    return {
      ok: false,
      sent: false,
      error: "Razorpay wouldn't process that refund. Nothing has been sent.",
    };
  }

  const { data, error } = await rpc("attach_refund_razorpay_id", {
    p_refund_id: input.refundId,
    p_razorpay_refund_id: razorpayRefundId,
    p_status: razorpayStatus,
  });
  if (error) {
    // The money is on its way back; only the record of it failed.
    reportError(error, {
      scope: "payments.refund.razorpay.attach",
      extra: { refundId: input.refundId, razorpayRefundId },
    });
    return {
      ok: false,
      sent: true,
      error:
        "The refund was sent, but recording it failed. Check the payment in Razorpay before retrying.",
    };
  }
  const status = String(data);
  return {
    ok: true,
    status: status === "succeeded" || status === "failed" ? status : "pending",
  };
}
