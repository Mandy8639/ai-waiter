import { describe, expect, it } from "vitest";
import {
  paidStatesFromRows,
  type PaidCoverageRow,
} from "@/lib/payments/paid-state-core";

// The rule behind the kitchen/history Paid badges: an order is paid
// only when a covering payment has settled.
const row = (
  orderId: string,
  status: string,
  method = "card",
): PaidCoverageRow => ({ orderId, status, method });

describe("paidStatesFromRows", () => {
  it("marks an order paid by a settled covering payment, with its method", () => {
    const states = paidStatesFromRows([row("o1", "succeeded", "upi")]);
    expect(states.get("o1")).toEqual({ paid: true, method: "upi" });
  });

  it("does not mark an order paid by a pending or failed payment", () => {
    const states = paidStatesFromRows([
      row("o1", "pending"),
      row("o2", "failed"),
    ]);
    expect(states.has("o1")).toBe(false);
    expect(states.has("o2")).toBe(false);
  });

  it("counts any settled coverage: a pending row does not hide a settled one", () => {
    const states = paidStatesFromRows([
      row("o1", "pending"),
      row("o1", "succeeded", "cash"),
    ]);
    expect(states.get("o1")).toEqual({ paid: true, method: "cash" });
  });

  it("keeps orders independent", () => {
    const states = paidStatesFromRows([
      row("o1", "succeeded"),
      row("o2", "pending"),
    ]);
    expect(states.get("o1")?.paid).toBe(true);
    expect(states.has("o2")).toBe(false);
  });

  it("is empty for no rows", () => {
    expect(paidStatesFromRows([]).size).toBe(0);
  });
});
