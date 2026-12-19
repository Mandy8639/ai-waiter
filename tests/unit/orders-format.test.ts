import { describe, expect, it } from "vitest";
import { formatMoney, localeForCurrency } from "@/lib/orders/format";

// Money display follows the currency, not the viewer's browser: an INR
// amount groups the Indian way (lakh/crore) no matter who is looking.
describe("formatMoney", () => {
  it("groups INR the Indian way", () => {
    expect(formatMoney(100000, "INR")).toBe("₹1,00,000.00");
    expect(formatMoney(1234567.89, "INR")).toBe("₹12,34,567.89");
    expect(formatMoney(168, "INR")).toBe("₹168.00");
  });

  it("leaves other currencies to the viewer's locale", () => {
    expect(localeForCurrency("INR")).toBe("en-IN");
    expect(localeForCurrency("inr")).toBe("en-IN");
    expect(localeForCurrency("USD")).toBeUndefined();
    // en-US is this test runner's locale; the point is USD formatting is
    // byte-identical to the pre-change behaviour.
    expect(formatMoney(100000, "USD")).toBe("$100,000.00");
    expect(formatMoney(12.5, "USD")).toBe("$12.50");
  });

  it("falls back to a plain label for a malformed currency", () => {
    expect(formatMoney(10, "US")).toBe("US 10.00");
  });
});
