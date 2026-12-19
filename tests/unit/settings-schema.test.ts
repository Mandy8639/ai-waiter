import { describe, expect, it } from "vitest";
import {
  operationalSettingsSchema,
  restaurantProfileSchema,
} from "@/lib/settings/schema";

describe("restaurantProfileSchema", () => {
  const valid = {
    name: "Nashta",
    timezone: "America/New_York",
    currency: "USD",
    country: "US",
    taxRate: 0.0825,
    serviceCharge: 0,
    gstInclusive: false,
  };

  it("accepts valid profile data", () => {
    expect(restaurantProfileSchema.safeParse(valid).success).toBe(true);
  });

  it("normalises country to upper case and rejects a malformed one", () => {
    const parsed = restaurantProfileSchema.safeParse({
      ...valid,
      country: "in",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.country).toBe("IN");
    expect(
      restaurantProfileSchema.safeParse({ ...valid, country: "IND" }).success,
    ).toBe(false);
    expect(
      restaurantProfileSchema.safeParse({ ...valid, country: "" }).success,
    ).toBe(false);
  });

  it("accepts a well-formed GSTIN and normalises it to upper case", () => {
    const parsed = restaurantProfileSchema.safeParse({
      ...valid,
      gstin: "27abcde1234f1z5",
    });
    expect(parsed.success).toBe(true);
    if (parsed.success) expect(parsed.data.gstin).toBe("27ABCDE1234F1Z5");
  });

  it("rejects a malformed GSTIN", () => {
    expect(
      restaurantProfileSchema.safeParse({ ...valid, gstin: "12345" }).success,
    ).toBe(false);
  });

  it("rejects a tax rate above 1", () => {
    expect(
      restaurantProfileSchema.safeParse({ ...valid, taxRate: 1.5 }).success,
    ).toBe(false);
  });

  it("rejects a negative tax rate", () => {
    expect(
      restaurantProfileSchema.safeParse({ ...valid, taxRate: -0.01 }).success,
    ).toBe(false);
  });

  it("rejects an invalid currency code", () => {
    expect(
      restaurantProfileSchema.safeParse({ ...valid, currency: "US" }).success,
    ).toBe(false);
  });
});

describe("operationalSettingsSchema", () => {
  const valid = {
    acceptingOrders: true,
    allowCustomerNotes: true,
    allowAiRecommendations: true,
    allowUpselling: true,
    maxOrderItems: 50,
  };

  it("accepts valid settings", () => {
    expect(operationalSettingsSchema.safeParse(valid).success).toBe(true);
  });

  it("rejects zero max order items", () => {
    expect(
      operationalSettingsSchema.safeParse({ ...valid, maxOrderItems: 0 })
        .success,
    ).toBe(false);
  });

  it("rejects a negative max order items", () => {
    expect(
      operationalSettingsSchema.safeParse({ ...valid, maxOrderItems: -5 })
        .success,
    ).toBe(false);
  });
});
