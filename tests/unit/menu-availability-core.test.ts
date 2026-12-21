import { describe, expect, it } from "vitest";
import {
  backAtPhrase,
  soldOutMatch,
} from "@/lib/ai/tools/menu-availability-core";

// The sold-out fix (menu-availability-core.ts): search_menu now names a
// sold-out dish instead of hiding it, and the return time reaches the
// model as a phrase computed in the restaurant's timezone — the waiter
// has no clock, so a raw timestamp would be rendered by guesswork.

const KOLKATA = "Asia/Kolkata";
const NEW_YORK = "America/New_York";

describe("backAtPhrase", () => {
  it("is null when the kitchen set no return time, or a bad one", () => {
    const now = new Date("2026-12-19T12:00:00Z");
    expect(backAtPhrase(null, KOLKATA, now)).toBeNull();
    expect(backAtPhrase("not-a-date", KOLKATA, now)).toBeNull();
  });

  it("says 'later today' when the dish returns the same local day", () => {
    // 17:30 in Kolkata (12:00 UTC); back at 20:00 Kolkata (14:30 UTC).
    const now = new Date("2026-12-19T12:00:00Z");
    expect(backAtPhrase("2026-12-19T14:30:00Z", KOLKATA, now)).toBe(
      "later today",
    );
  });

  it("says 'tomorrow' for the next local day, even when UTC disagrees", () => {
    // 23:30 in Kolkata on Dec 19 (18:00 UTC); back Dec 20, 11:00 Kolkata
    // (05:30 UTC) — tomorrow in Kolkata, and the UTC dates differ too,
    // but the case that bites is the reverse, below.
    const now = new Date("2026-12-19T18:00:00Z");
    expect(backAtPhrase("2026-12-20T05:30:00Z", KOLKATA, now)).toBe("tomorrow");
  });

  it("uses the restaurant's day boundary, not UTC's", () => {
    // 01:00 in Kolkata on Dec 20 (19:30 UTC Dec 19); back at 02:00
    // Kolkata (20:30 UTC Dec 19). Same UTC date, same Kolkata date —
    // 'later today', where a UTC reading would also say today, but a
    // New York reading (Dec 19, 14:30) would call Dec 19 'today' and
    // the 20:30 UTC return 'today' too — so assert the Kolkata answer
    // and the different New York answer to prove the timezone is used.
    const now = new Date("2026-12-19T19:30:00Z");
    expect(backAtPhrase("2026-12-19T20:30:00Z", KOLKATA, now)).toBe(
      "later today",
    );
    // In New York it is Dec 19 14:30; the return (15:30 NY) is also
    // Dec 19 — same phrase, so use the tomorrow case to separate them:
    expect(backAtPhrase("2026-12-20T05:30:00Z", NEW_YORK, now)).toBe(
      "tomorrow",
    );
    expect(backAtPhrase("2026-12-20T05:30:00Z", KOLKATA, now)).toBe(
      "later today",
    );
  });

  it("gives a dated phrase beyond tomorrow", () => {
    const now = new Date("2026-12-19T12:00:00Z"); // Sat Dec 19, 17:30 Kolkata
    const phrase = backAtPhrase("2026-12-22T05:30:00Z", KOLKATA, now);
    expect(phrase).toBe("on Tue, Dec 22");
  });
});

describe("soldOutMatch", () => {
  it("carries the dish name with its return phrase", () => {
    const now = new Date("2026-12-19T12:00:00Z");
    expect(
      soldOutMatch({
        name: "Mango Kulfi",
        availableAgainAt: "2026-12-20T05:30:00Z",
        timeZone: KOLKATA,
        now,
      }),
    ).toEqual({ name: "Mango Kulfi", backAt: "tomorrow" });
    expect(
      soldOutMatch({
        name: "Mango Kulfi",
        availableAgainAt: null,
        timeZone: KOLKATA,
        now,
      }),
    ).toEqual({ name: "Mango Kulfi", backAt: null });
  });
});
