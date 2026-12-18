// @vitest-environment node
//
// Razorpay checkout core: a Tableside payment becomes a Payment Link
// request, and Razorpay's answer becomes an id + URL. Pure — the I/O
// lives in api.ts / checkout.ts and is exercised against Razorpay's
// test mode in the phase's end-to-end run.
import { describe, expect, it } from "vitest";
import {
  PaymentLinkResponseError,
  buildPaymentLinkRequest,
  parsePaymentLinkResponse,
} from "@/lib/payments/razorpay/checkout-core";

describe("buildPaymentLinkRequest", () => {
  it("charges the frozen total in paise, tip included", () => {
    const request = buildPaymentLinkRequest({
      paymentId: "0f8fad5b-d9cb-469f-a165-70867728950c",
      totalAmount: "1234.50",
      currency: "INR",
      restaurantName: "Saffron & Sage",
      callbackUrl: "https://tableside.menu/r/saffron/order/abc?paid=1",
    });
    expect(request.amount).toBe(123450);
    expect(request.currency).toBe("INR");
    expect(request.reference_id).toBe("0f8fad5b-d9cb-469f-a165-70867728950c");
    expect(request.description).toBe("Your order at Saffron & Sage");
    expect(request.callback_url).toBe(
      "https://tableside.menu/r/saffron/order/abc?paid=1",
    );
    expect(request.callback_method).toBe("get");
  });

  it("never accepts a partial payment or chases the diner", () => {
    const request = buildPaymentLinkRequest({
      paymentId: "pay_1",
      totalAmount: 10,
      currency: "inr",
      restaurantName: "Cafe",
      callbackUrl: "https://example.com/paid",
    });
    expect(request.accept_partial).toBe(false);
    expect(request.reminder_enable).toBe(false);
    expect(request.notify).toEqual({ sms: false, email: false });
    // A lowercase currency from the database is normalised for Razorpay.
    expect(request.currency).toBe("INR");
    expect(request.amount).toBe(1000);
  });
});

describe("parsePaymentLinkResponse", () => {
  it("takes the id and the short URL", () => {
    expect(
      parsePaymentLinkResponse({
        id: "plink_MnoPqrStuVwx",
        short_url: "https://rzp.io/l/abc123",
        status: "created",
      }),
    ).toEqual({ id: "plink_MnoPqrStuVwx", url: "https://rzp.io/l/abc123" });
  });

  it("refuses an answer without a usable link", () => {
    for (const body of [
      null,
      {},
      { id: "plink_x" },
      { short_url: "https://rzp.io/l/abc123" },
      { id: "", short_url: "https://rzp.io/l/abc123" },
      { id: "plink_x", short_url: "" },
    ]) {
      expect(() => parsePaymentLinkResponse(body)).toThrow(
        PaymentLinkResponseError,
      );
    }
  });
});
