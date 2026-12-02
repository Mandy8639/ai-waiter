import { describe, expect, it } from "vitest";
import {
  DEFAULT_KITCHEN_DELAY_MINUTES,
  isValidKitchenDelay,
  lateClockStart,
  minutesLate,
} from "@/lib/kitchen/delay-core";
import { kitchenDelayPayload } from "@/lib/push/dispatch-core";

/**
 * Kitchen-delay alerts (20261207090000): the kitchen board's "Late"
 * badge follows the same rule as the database's push, and the push says
 * where and how long, never what.
 */

const NOW = new Date("2026-12-02T19:00:00Z").getTime();
const minutesAgo = (m: number) => new Date(NOW - m * 60_000).toISOString();

describe("when an order is late", () => {
  const order = (
    status: string,
    placedMinutesAgo: number,
    pickupStartMinutesAgo?: number,
  ) => ({
    status,
    createdAt: minutesAgo(placedMinutesAgo),
    pickup:
      pickupStartMinutesAgo === undefined
        ? null
        : { startAt: minutesAgo(pickupStartMinutesAgo) },
  });

  it("is late from the threshold on, for every status the kitchen still owns", () => {
    for (const status of ["pending", "confirmed", "preparing"]) {
      expect(minutesLate(order(status, 24), NOW, 25)).toBeNull();
      expect(minutesLate(order(status, 25), NOW, 25)).toBe(25);
      expect(minutesLate(order(status, 40), NOW, 25)).toBe(40);
    }
  });

  it("is never late once it's ready, served or cancelled", () => {
    for (const status of ["ready", "served", "cancelled"]) {
      expect(minutesLate(order(status, 90), NOW, 25)).toBeNull();
    }
  });

  it("counts a pickup order from when the kitchen should start it", () => {
    // Ordered 3 hours ago for a slot whose ticket released 10 minutes ago.
    expect(minutesLate(order("confirmed", 180, 10), NOW, 25)).toBeNull();
    expect(minutesLate(order("confirmed", 180, 30), NOW, 25)).toBe(30);
    expect(lateClockStart(order("confirmed", 180, 10))).toBe(NOW - 10 * 60_000);
  });

  it("a threshold of 0 turns it off, and a six-hour-old order is lost, not late", () => {
    expect(minutesLate(order("preparing", 90), NOW, 0)).toBeNull();
    expect(minutesLate(order("preparing", 6 * 60), NOW, 25)).toBeNull();
  });

  it("accepts the same settings the database does", () => {
    expect(DEFAULT_KITCHEN_DELAY_MINUTES).toBe(25);
    for (const ok of [0, 5, 25, 180])
      expect(isValidKitchenDelay(ok)).toBe(true);
    for (const bad of [1, 4, 181, 12.5, Number.NaN, -5]) {
      expect(isValidKitchenDelay(bad)).toBe(false);
    }
  });
});

describe("the push", () => {
  it("says where and how long — no dish, no price — and rings as its own alert", () => {
    const payload = kitchenDelayPayload(
      {
        id: "o1",
        orderNumber: 12,
        itemCount: 3,
        table: { number: "4", displayName: null },
      },
      27,
    );
    expect(payload).toEqual({
      title: "Order #12 is running late",
      body: "Table 4 · 27 min since it should have started",
      url: "/dashboard/kitchen",
      tag: "delay-o1",
      group: "delay-o1",
      urgent: true,
    });
  });
});
