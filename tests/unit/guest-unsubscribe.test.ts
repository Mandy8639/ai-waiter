import { readFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  parseUnsubscribeToken,
  unsubscribeLinks,
} from "@/lib/guests/unsubscribe-core";
import {
  renderRecoveryApology,
  renderReviewRequest,
  renderWelcomeReward,
} from "@/lib/email/templates";

/**
 * One-click unsubscribe (20261209090000): every guest email carries its
 * way out, in the footer and in the headers mail clients use, and
 * nothing unsubscribes on a GET.
 */

const TOKEN = "3f2b8c1e-9d4a-4c6b-8e2f-1a2b3c4d5e6f";

describe("the token and the links", () => {
  it("accepts a uuid, in any case, and nothing else", () => {
    expect(parseUnsubscribeToken(TOKEN)).toBe(TOKEN);
    expect(parseUnsubscribeToken(TOKEN.toUpperCase())).toBe(TOKEN);
    for (const junk of ["", null, undefined, "abc", `${TOKEN}x`, "'; drop"]) {
      expect(parseUnsubscribeToken(junk)).toBeNull();
    }
  });

  it("gives a footer page and RFC 8058 one-click headers", () => {
    expect(unsubscribeLinks("https://tableside.menu/", TOKEN)).toEqual({
      pageUrl: `https://tableside.menu/unsubscribe/${TOKEN}`,
      headers: {
        "List-Unsubscribe": `<https://tableside.menu/api/unsubscribe/${TOKEN}>`,
        "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
      },
    });
  });
});

describe("every guest email carries the link", () => {
  const url = `https://tableside.menu/unsubscribe/${TOKEN}`;

  it("the review ask, the apology and the welcome code", () => {
    const emails = [
      renderReviewRequest({
        restaurantName: "Nashta",
        guestName: "Mary",
        reviewUrl: "https://g.page/r/x/review",
        unsubscribeUrl: url,
      }),
      renderRecoveryApology({
        restaurantName: "Nashta",
        guestName: "Mary",
        message: "Sorry.",
        reviewUrl: null,
        unsubscribeUrl: url,
      }),
      renderWelcomeReward({
        restaurantName: "Nashta",
        guestName: "Mary",
        rewardLabel: "Free Naan",
        code: "ABCDEFGHJK",
        expiresLabel: "Dec 18",
        menuUrl: "https://tableside.menu/r/nashta/menu",
        unsubscribeUrl: url,
      }),
    ];
    for (const email of emails) {
      expect(email.html).toContain(`href="${url}"`);
      expect(email.html).toContain(">Unsubscribe</a>");
      expect(email.text).toContain(`Unsubscribe: ${url}`);
    }
  });

  it("each sender passes the headers along", () => {
    for (const file of [
      "src/lib/automations/review-sweep.ts",
      "src/lib/automations/review-actions.ts",
      "src/lib/guests/reward-email.ts",
    ]) {
      const source = readFileSync(path.resolve(file), "utf8");
      expect(source, file).toContain("unsubscribeLinks(");
      expect(source, file).toMatch(/headers: links\?\.headers/);
    }
  });
});

describe("nothing unsubscribes on a GET", () => {
  it("the one-click endpoint answers POST only", () => {
    const route = readFileSync(
      path.resolve("src/app/api/unsubscribe/[token]/route.ts"),
      "utf8",
    );
    expect(route).toMatch(/export async function POST/);
    expect(route).not.toMatch(/export (async function|const) GET/);
  });

  it("the footer page only asks; the button's server action does it", () => {
    const page = readFileSync(
      path.resolve("src/app/unsubscribe/[token]/page.tsx"),
      "utf8",
    );
    expect(page).toContain("guest_unsubscribe_preview");
    expect(page).not.toContain('"unsubscribe_guest_email"');
  });
});
