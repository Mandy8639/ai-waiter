import { describe, expect, it } from "vitest";
import {
  REWARD_CODE_PATTERN,
  normalizeRewardCodeInput,
  pickRewardDiscount,
  pointsForTotal,
  rewardExpiryLabel,
  type RewardLine,
} from "@/lib/guests/reward-core";

/**
 * The display-side half of the welcome reward (Growth Suite A2). The
 * database re-does every one of these decisions at submit; these tests
 * pin the shared rule so the cart's number and the order's number are
 * the same number, and the code a guest types is judged the way the
 * database judges it.
 */

describe("reward codes", () => {
  it("accepts a well-formed code, typed any way a guest would type it", () => {
    expect(normalizeRewardCodeInput("K7QX2M9P4D")).toBe("K7QX2M9P4D");
    expect(normalizeRewardCodeInput("k7qx2m9p4d")).toBe("K7QX2M9P4D");
    expect(normalizeRewardCodeInput(" K7QX-2M9P 4D ")).toBe("K7QX2M9P4D");
  });

  it("rejects shapes the database never mints", () => {
    expect(normalizeRewardCodeInput("K7QX2M9P4")).toBeNull(); // too short
    expect(normalizeRewardCodeInput("K7QX2M9P4DD")).toBeNull(); // too long
    expect(normalizeRewardCodeInput("O7QX2M9P4D")).toBeNull(); // O is excluded
    expect(normalizeRewardCodeInput("17QX2M9P4D")).toBeNull(); // 1 is excluded
    expect(normalizeRewardCodeInput("")).toBeNull();
  });

  it("the pattern covers exactly the minted alphabet", () => {
    expect(REWARD_CODE_PATTERN.test("ABCDEFGHJK")).toBe(true);
    expect(REWARD_CODE_PATTERN.test("ZZZZ222222")).toBe(true);
  });
});

const dishOffer = {
  kind: "dish" as const,
  menuItemId: "dish-1",
  categoryId: null,
  capAmount: null,
};

const capOffer = {
  kind: "category_cap" as const,
  menuItemId: null,
  categoryId: "apps",
  capAmount: 10,
};

function line(overrides: Partial<RewardLine> = {}): RewardLine {
  return {
    cartItemId: "line-1",
    menuItemId: "dish-1",
    categoryId: "apps",
    unitPrice: 9,
    ...overrides,
  };
}

describe("pickRewardDiscount", () => {
  it("a dish code takes one unit of that dish, however many were ordered", () => {
    expect(pickRewardDiscount([line()], dishOffer)).toEqual({
      cartItemId: "line-1",
      amount: 9,
    });
  });

  it("a dish code ignores every other dish", () => {
    expect(
      pickRewardDiscount([line({ menuItemId: "dish-2" })], dishOffer),
    ).toBeNull();
  });

  it("a category code takes the priciest eligible unit, up to the cap", () => {
    const picked = pickRewardDiscount(
      [
        line({ cartItemId: "cheap", unitPrice: 6 }),
        line({ cartItemId: "dear", unitPrice: 14 }),
        line({ cartItemId: "main", categoryId: "mains", unitPrice: 22 }),
      ],
      capOffer,
    );
    expect(picked).toEqual({ cartItemId: "dear", amount: 10 });
  });

  it("a category code under the cap takes the whole unit", () => {
    expect(pickRewardDiscount([line({ unitPrice: 7.5 })], capOffer)).toEqual({
      cartItemId: "line-1",
      amount: 7.5,
    });
  });

  it("an empty or ineligible cart gets nothing", () => {
    expect(pickRewardDiscount([], dishOffer)).toBeNull();
    expect(
      pickRewardDiscount([line({ categoryId: "mains" })], capOffer),
    ).toBeNull();
  });

  it("an unconfigured offer gets nothing rather than guessing", () => {
    expect(
      pickRewardDiscount([line()], {
        kind: "dish",
        menuItemId: null,
        categoryId: null,
        capAmount: null,
      }),
    ).toBeNull();
    expect(
      pickRewardDiscount([line()], {
        kind: "category_cap",
        menuItemId: null,
        categoryId: "apps",
        capAmount: null,
      }),
    ).toBeNull();
  });
});

describe("pointsForTotal", () => {
  it("floors to whole dollars at the default rate", () => {
    expect(pointsForTotal(24.99, 1)).toBe(24);
    expect(pointsForTotal(25, 1)).toBe(25);
    expect(pointsForTotal(0.99, 1)).toBe(0);
  });

  it("honours the owner's rate, including off", () => {
    expect(pointsForTotal(10, 2)).toBe(20);
    expect(pointsForTotal(10.9, 0.5)).toBe(5);
    expect(pointsForTotal(10, 0)).toBe(0);
  });

  it("never goes negative or fractional", () => {
    expect(pointsForTotal(-5, 1)).toBe(0);
    expect(pointsForTotal(10, -1)).toBe(0);
    expect(pointsForTotal(Number.NaN, 1)).toBe(0);
  });
});

describe("rewardExpiryLabel", () => {
  it("names the last day in words a guest understands", () => {
    expect(rewardExpiryLabel("2026-12-18T23:59:59Z")).toBe("Dec 18");
  });

  it("an unparseable date says nothing rather than something wrong", () => {
    expect(rewardExpiryLabel("not a date")).toBe("");
  });
});
