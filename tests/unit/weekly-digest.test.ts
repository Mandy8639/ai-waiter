import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { lastWeekStartIfMonday, weekLabel } from "@/lib/email/send-core";
import { renderWeeklyDigest, weekOverWeek } from "@/lib/email/templates";

/**
 * The Monday digest (20261208090000): which week, on whose Monday, and
 * what the email says — only real numbers, nothing shown that isn't
 * there, everything escaped.
 */

describe("which week, on whose Monday", () => {
  it("sends on the restaurant's own Monday, for the Monday–Sunday just finished", () => {
    // 13:00 UTC on Monday 2026-11-30.
    const now = new Date("2026-11-30T13:00:00Z");
    expect(lastWeekStartIfMonday(now, "America/New_York")).toBe("2026-11-23");
    expect(lastWeekStartIfMonday(now, "Asia/Kolkata")).toBe("2026-11-23");
    expect(lastWeekStartIfMonday(now, "UTC")).toBe("2026-11-23");
  });

  it("does nothing where it isn't Monday yet, or any more", () => {
    // 03:00 UTC Monday is still Sunday evening in Los Angeles.
    expect(
      lastWeekStartIfMonday(
        new Date("2026-11-30T03:00:00Z"),
        "America/Los_Angeles",
      ),
    ).toBeNull();
    // 13:00 UTC Monday is already Tuesday in Kiribati.
    expect(
      lastWeekStartIfMonday(
        new Date("2026-11-30T13:00:00Z"),
        "Pacific/Kiritimati",
      ),
    ).toBeNull();
    expect(
      lastWeekStartIfMonday(new Date("2026-12-02T13:00:00Z"), "UTC"),
    ).toBeNull();
  });

  it("labels the week, across a month boundary too", () => {
    expect(weekLabel("2026-11-16")).toBe("Nov 16 – 22");
    expect(weekLabel("2026-11-30")).toBe("Nov 30 – Dec 6");
  });
});

describe("the email", () => {
  const base = {
    restaurantName: "Nashta",
    weekLabel: "Nov 23 – 29",
    currency: "USD",
    orderCount: 42,
    orderValue: 1100,
    prevOrderCount: 40,
    prevOrderValue: 1000,
    cancelledCount: 0,
    topItems: [{ name: "Masala <Dosa>", quantity: 18 }],
    feedbackCount: 0,
    avgRating: null,
    lowRatingCount: 0,
    guestsNew: 0,
    guestsReturning: 0,
    reviewAsksSent: 0,
    ownerAlerts: 0,
    aiIncidents: 0,
    reportsUrl: "https://tableside.menu/dashboard/reports",
    automationsUrl: "https://tableside.menu/dashboard/automations",
    settingsUrl: "https://tableside.menu/dashboard/settings",
  };

  it("puts the answer in the subject and compares only with the week before", () => {
    const email = renderWeeklyDigest(base);
    expect(email.subject).toBe("Nashta last week: 42 orders, $1,100.00");
    expect(email.text).toContain(
      "42 orders worth $1,100.00, up 10% on the week before.",
    );
    expect(weekOverWeek(90, 100)).toBe("down 10% on the week before");
    expect(weekOverWeek(100, 100)).toBe("the same as the week before");
    expect(weekOverWeek(100, 0)).toBeNull();
  });

  it("leaves out sections with nothing in them rather than showing zeros", () => {
    const email = renderWeeklyDigest(base);
    expect(email.text).not.toMatch(/Guests:|Feedback & reviews:/);
    expect(email.text).not.toMatch(/0 /);
  });

  it("reports guests, ratings, review asks, alerts and waiter trouble when there are some", () => {
    const email = renderWeeklyDigest({
      ...base,
      feedbackCount: 9,
      avgRating: 4.3,
      lowRatingCount: 1,
      guestsNew: 5,
      guestsReturning: 3,
      reviewAsksSent: 7,
      ownerAlerts: 1,
      aiIncidents: 2,
    });
    expect(email.text).toContain("5 new guests left their details.");
    expect(email.text).toContain("3 guests you'd seen before came back.");
    expect(email.text).toContain(
      "9 ratings, averaging 4.3 of 5 (1 of them 1–2 stars).",
    );
    expect(email.text).toContain("7 Google review asks sent.");
    expect(email.text).toContain("1 unhappy-guest alert raised for you.");
    expect(email.text).toContain("The AI waiter had trouble with 2 replies.");
    // No invented outcome numbers.
    expect(email.text).not.toMatch(/reviews gained|new reviews/i);
  });

  it("escapes what restaurants typed and says how to stop it", () => {
    const email = renderWeeklyDigest(base);
    expect(email.html).toContain("Masala &lt;Dosa&gt;");
    expect(email.html).not.toContain("<Dosa>");
    expect(email.text).toMatch(/Monday digest is on\. Change email settings:/);
  });
});

describe("the schedule", () => {
  it("rides the daily summary's cron, after its secret check — no new cron job", () => {
    const route = readFileSync(
      path.resolve("src/app/api/cron/daily-summary/route.ts"),
      "utf8",
    );
    expect(route.indexOf("isAuthorizedCronRequest(")).toBeLessThan(
      route.indexOf("runWeeklyDigests()"),
    );
    const config = JSON.parse(
      readFileSync(path.resolve("vercel.json"), "utf8"),
    );
    expect(
      (config.crons as { path: string }[]).filter((c) =>
        c.path.includes("weekly-digest"),
      ),
    ).toEqual([]);
  });
});
