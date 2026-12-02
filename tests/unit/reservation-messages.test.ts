import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  renderNoShowFollowup,
  renderReservationReminder,
} from "@/lib/email/templates";
import {
  utcToZonedWallClock,
  zonedWallClockToUtc,
} from "@/lib/reservations/timezone";

/**
 * Reservation reminders and the no-show follow-up (20261210090000): the
 * words, and the reschedule form's clock.
 */
describe("the emails", () => {
  it("the reminder says when, for how many, and to tell the restaurant if plans change", () => {
    const email = renderReservationReminder({
      restaurantName: "Nashta <Cafe>",
      guestName: "Priya Shah",
      whenLabel: "Fri, Dec 4, 7:30 PM EST",
      partySize: 4,
      restaurantUrl: "https://tableside.menu/r/nashta",
    });
    expect(email.subject).toBe(
      "Reminder: Nashta <Cafe>, Fri, Dec 4, 7:30 PM EST",
    );
    expect(email.text).toContain("Hi Priya,");
    expect(email.text).toContain("Fri, Dec 4, 7:30 PM EST, for 4 people.");
    expect(email.html).toContain("Nashta &lt;Cafe&gt;");
    expect(email.html).not.toContain("<Cafe>");
  });

  it("the follow-up is warm, offers to rebook, and says it won't repeat — no fee, no incentive", () => {
    const email = renderNoShowFollowup({
      restaurantName: "Nashta",
      guestName: "Priya",
      whenLabel: "Fri, Dec 4, 7:30 PM EST",
      rebookUrl: "https://tableside.menu/r/nashta/reserve",
    });
    expect(email.text).toContain("We missed you at Nashta");
    expect(email.text).toContain(
      "Book again: https://tableside.menu/r/nashta/reserve",
    );
    expect(email.text).toMatch(/We won't send another\./);
    expect(email.text).not.toMatch(/fee|charge|discount|free/i);
  });
});

describe("the reschedule form's clock", () => {
  it("shows a stored instant as the restaurant's wall clock, and round-trips", () => {
    const iso = "2026-12-04T00:30:00.000Z";
    expect(utcToZonedWallClock(iso, "America/New_York")).toBe(
      "2026-12-03T19:30",
    );
    expect(zonedWallClockToUtc("2026-12-03T19:30", "America/New_York")).toBe(
      iso,
    );
    expect(utcToZonedWallClock("nonsense", "UTC")).toBeNull();
  });
});

describe("the sweep's boundary", () => {
  it("is never a server action and is imported only by the secret-checked guest-messages route", () => {
    const source = readFileSync(
      path.resolve("src/lib/reservations/message-sweep.ts"),
      "utf8",
    );
    expect(source).toMatch(/import "server-only"/);
    expect(source).not.toMatch(/^\s*["']use server["']/m);
    const route = readFileSync(
      path.resolve("src/app/api/cron/review-requests/route.ts"),
      "utf8",
    );
    expect(route.lastIndexOf("isAuthorizedCronRequest(")).toBeLessThan(
      route.indexOf("runReservationMessages()"),
    );
  });
});
