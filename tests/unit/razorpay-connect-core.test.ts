// @vitest-environment node
//
// Razorpay connect-panel core: key-id shape (mirrors the database's
// own check), the webhook URL, probe classification, and how the two
// combine into the panel's state.
import { describe, expect, it } from "vitest";
import {
  classifyProbeError,
  isRazorpayKeyId,
  keyModeOf,
  panelStatusFor,
  webhookUrlFor,
  type RazorpayConnectionInfo,
} from "@/lib/payments/razorpay/connect-core";

describe("isRazorpayKeyId", () => {
  it("accepts test and live key ids", () => {
    expect(isRazorpayKeyId("rzp_test_1DP5mmOlF5G5ag")).toBe(true);
    expect(isRazorpayKeyId("rzp_live_AbC123xYz")).toBe(true);
  });

  it("refuses everything else", () => {
    for (const bad of [
      "",
      "rzp_prod_abc",
      "rzp_test_",
      "rzp_test_has-dash",
      "key_123",
      " rzp_test_abc ",
    ]) {
      expect(isRazorpayKeyId(bad)).toBe(false);
    }
  });
});

describe("keyModeOf + webhookUrlFor", () => {
  it("reads the mode from the prefix", () => {
    expect(keyModeOf("rzp_test_x")).toBe("test");
    expect(keyModeOf("rzp_live_x")).toBe("live");
  });

  it("builds the per-restaurant webhook URL, tolerating a trailing slash", () => {
    expect(webhookUrlFor("https://tableside.menu", "r-1")).toBe(
      "https://tableside.menu/api/webhooks/razorpay/r-1",
    );
    expect(webhookUrlFor("https://tableside.menu/", "r-1")).toBe(
      "https://tableside.menu/api/webhooks/razorpay/r-1",
    );
  });
});

describe("classifyProbeError", () => {
  it("an auth refusal from Razorpay is auth_failed", () => {
    expect(classifyProbeError({ status: 401 })).toBe("auth_failed");
    expect(classifyProbeError({ status: 403 })).toBe("auth_failed");
  });

  it("a server error or an unreachable Razorpay is not the keys' fault", () => {
    expect(classifyProbeError({ status: 500 })).toBe("unreachable");
    expect(
      classifyProbeError({
        message: "Couldn't reach Razorpay. Please try again.",
      }),
    ).toBe("unreachable");
  });

  it("stored material that can't even be read is auth_failed", () => {
    expect(classifyProbeError({ message: "bad key material" })).toBe(
      "auth_failed",
    );
    expect(classifyProbeError({})).toBe("auth_failed");
  });
});

describe("panelStatusFor", () => {
  const connection: RazorpayConnectionInfo = {
    keyId: "rzp_live_x",
    keyMode: "live",
    connectedAt: "2026-12-18T00:00:00Z",
    updatedAt: "2026-12-18T00:00:00Z",
  };

  it("no connection row is not_connected whatever the probe said", () => {
    expect(panelStatusFor(null, "ok")).toEqual({ kind: "not_connected" });
    expect(panelStatusFor(null, "auth_failed")).toEqual({
      kind: "not_connected",
    });
  });

  it("only an auth failure needs attention; unreachable stays connected", () => {
    expect(panelStatusFor(connection, "ok").kind).toBe("connected");
    expect(panelStatusFor(connection, "unreachable").kind).toBe("connected");
    expect(panelStatusFor(connection, "auth_failed").kind).toBe(
      "needs_attention",
    );
  });
});
