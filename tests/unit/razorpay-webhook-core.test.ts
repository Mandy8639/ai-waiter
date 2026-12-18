// @vitest-environment node
//
// Razorpay webhook core: signature verification and event parsing.
// Pure — the route's database work is covered by the DB suite
// (tests/integration/db/razorpay-payments.test.ts).
import { createHmac } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  razorpayEventFrom,
  verifyRazorpaySignature,
} from "@/lib/payments/razorpay/webhook-core";

const SECRET = "whsec_test_secret";
const sign = (body: string, secret = SECRET) =>
  createHmac("sha256", secret).update(body).digest("hex");

describe("verifyRazorpaySignature", () => {
  const body = JSON.stringify({ event: "payment_link.paid" });

  it("accepts a correctly signed body", () => {
    expect(
      verifyRazorpaySignature({
        body,
        signature: sign(body),
        webhookSecret: SECRET,
      }),
    ).toBe(true);
  });

  it("rejects a tampered body, a wrong secret, and a missing signature", () => {
    expect(
      verifyRazorpaySignature({
        body: body + " ",
        signature: sign(body),
        webhookSecret: SECRET,
      }),
    ).toBe(false);
    expect(
      verifyRazorpaySignature({
        body,
        signature: sign(body, "another_secret"),
        webhookSecret: SECRET,
      }),
    ).toBe(false);
    expect(
      verifyRazorpaySignature({
        body,
        signature: null,
        webhookSecret: SECRET,
      }),
    ).toBe(false);
    expect(
      verifyRazorpaySignature({
        body,
        signature: "abcd",
        webhookSecret: SECRET,
      }),
    ).toBe(false);
  });
});

describe("razorpayEventFrom", () => {
  it("reads a paid link: link id, payment id, amount, currency, method", () => {
    expect(
      razorpayEventFrom({
        event: "payment_link.paid",
        payload: {
          payment_link: {
            entity: { id: "plink_MnoPqr", reference_id: "pay-row-1" },
          },
          payment: {
            entity: {
              id: "pay_AbCdEf",
              amount: 123450,
              currency: "INR",
              method: "upi",
            },
          },
        },
      }),
    ).toEqual({
      kind: "link_paid",
      paymentLinkId: "plink_MnoPqr",
      paymentId: "pay_AbCdEf",
      amountMinorUnits: 123450,
      currency: "INR",
      method: "upi",
    });
  });

  it("reads an expired and a cancelled link", () => {
    for (const [event, status] of [
      ["payment_link.expired", "expired"],
      ["payment_link.cancelled", "cancelled"],
    ] as const) {
      expect(
        razorpayEventFrom({
          event,
          payload: { payment_link: { entity: { id: "plink_X" } } },
        }),
      ).toEqual({ kind: "link_closed", paymentLinkId: "plink_X", status });
    }
  });

  it("reads a processed refund", () => {
    expect(
      razorpayEventFrom({
        event: "refund.processed",
        payload: {
          refund: {
            entity: { id: "rfnd_X", payment_id: "pay_Y", amount: 25000 },
          },
        },
      }),
    ).toEqual({
      kind: "refund_processed",
      refundId: "rfnd_X",
      paymentId: "pay_Y",
      amountMinorUnits: 25000,
    });
  });

  it("reads a failed refund", () => {
    expect(
      razorpayEventFrom({
        event: "refund.failed",
        payload: {
          refund: { entity: { id: "rfnd_X", payment_id: "pay_Y" } },
        },
      }),
    ).toEqual({
      kind: "refund_failed",
      refundId: "rfnd_X",
      paymentId: "pay_Y",
    });
  });

  it("ignores everything else, including payment.captured", () => {
    // payment.captured names no link; payment_link.paid is the only
    // settle trigger by design.
    expect(
      razorpayEventFrom({
        event: "payment.captured",
        payload: {
          payment: {
            entity: { id: "pay_Y", amount: 100, currency: "INR" },
          },
        },
      }),
    ).toBeNull();
    expect(razorpayEventFrom({ event: "order.paid" })).toBeNull();
    expect(razorpayEventFrom(null)).toBeNull();
    expect(razorpayEventFrom("payment_link.paid")).toBeNull();
  });

  it("ignores malformed payloads instead of half-reading them", () => {
    expect(
      razorpayEventFrom({
        event: "payment_link.paid",
        payload: { payment_link: { entity: { id: "plink_X" } } },
      }),
    ).toBeNull();
    expect(
      razorpayEventFrom({
        event: "payment_link.paid",
        payload: {
          payment_link: { entity: { id: "plink_X" } },
          payment: {
            entity: { id: "pay_Y", amount: -5, currency: "INR" },
          },
        },
      }),
    ).toBeNull();
    expect(
      razorpayEventFrom({
        event: "refund.processed",
        payload: { refund: { entity: { id: "rfnd_X", amount: 100 } } },
      }),
    ).toBeNull();
  });
});
