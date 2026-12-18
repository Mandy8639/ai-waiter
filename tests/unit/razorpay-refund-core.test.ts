// @vitest-environment node
//
// Razorpay refund core: request building, response parsing, and the
// receipt-based retry check that substitutes for the idempotency key
// Razorpay doesn't offer.
import { describe, expect, it } from "vitest";
import {
  RefundResponseError,
  buildRazorpayRefund,
  findReceiptRefund,
  parseRazorpayRefund,
  parseRazorpayRefundList,
  type RazorpayRefund,
} from "@/lib/payments/razorpay/refund-core";

describe("buildRazorpayRefund", () => {
  it("carries the Tableside record id as the receipt and in the notes", () => {
    const request = buildRazorpayRefund({
      receipt: "refund-row-1",
      amountMinorUnits: 500,
      reason: "Guest changed their mind",
    });
    expect(request.amount).toBe(500);
    expect(request.speed).toBe("normal");
    expect(request.receipt).toBe("refund-row-1");
    expect(request.notes.tableside_refund_id).toBe("refund-row-1");
    expect(request.notes.reason).toBe("Guest changed their mind");
  });

  it("omits the reason note when there is none, and truncates a long one", () => {
    expect(
      buildRazorpayRefund({ receipt: "r1", amountMinorUnits: 1 }).notes,
    ).toEqual({ tableside_refund_id: "r1" });
    const long = buildRazorpayRefund({
      receipt: "r1",
      amountMinorUnits: 1,
      reason: "x".repeat(500),
    });
    expect(long.notes.reason).toHaveLength(200);
  });
});

describe("parseRazorpayRefund", () => {
  it("reads a refund entity", () => {
    expect(
      parseRazorpayRefund({
        id: "rfnd_X",
        status: "pending",
        amount: 500,
        receipt: "refund-row-1",
        notes: { tableside_refund_id: "refund-row-1" },
      }),
    ).toEqual({
      id: "rfnd_X",
      status: "pending",
      amountMinorUnits: 500,
      receipt: "refund-row-1",
      notes: { tableside_refund_id: "refund-row-1" },
    });
  });

  it("refuses an unusable answer", () => {
    for (const body of [
      null,
      {},
      { id: "rfnd_X" },
      { id: "", status: "pending", amount: 1 },
    ]) {
      expect(() => parseRazorpayRefund(body)).toThrow(RefundResponseError);
    }
  });
});

describe("parseRazorpayRefundList + findReceiptRefund", () => {
  const refund = (over: Partial<RazorpayRefund>): RazorpayRefund => ({
    id: "rfnd_1",
    status: "pending",
    amountMinorUnits: 500,
    receipt: null,
    notes: null,
    ...over,
  });

  it("parses the items wrapper and skips unusable entries", () => {
    const list = parseRazorpayRefundList({
      items: [
        { id: "rfnd_1", status: "processed", amount: 500 },
        { nonsense: true },
        null,
      ],
    });
    expect(list).toHaveLength(1);
    expect(list[0].id).toBe("rfnd_1");
    expect(parseRazorpayRefundList({})).toEqual([]);
    expect(parseRazorpayRefundList(null)).toEqual([]);
  });

  it("finds an earlier attempt by receipt or by the notes copy", () => {
    const byReceipt = refund({ id: "rfnd_a", receipt: "row-1" });
    const byNotes = refund({
      id: "rfnd_b",
      notes: { tableside_refund_id: "row-2" },
    });
    expect(findReceiptRefund([byReceipt, byNotes], "row-1")?.id).toBe("rfnd_a");
    expect(findReceiptRefund([byReceipt, byNotes], "row-2")?.id).toBe("rfnd_b");
    expect(findReceiptRefund([byReceipt], "row-9")).toBeNull();
  });

  it("never reuses a failed refund — a retry should genuinely retry", () => {
    const failed = refund({ id: "rfnd_f", status: "failed", receipt: "row-1" });
    expect(findReceiptRefund([failed], "row-1")).toBeNull();
  });
});
