import { describe, expect, it } from "vitest";
import {
  HONEYPOT_FIELD,
  ORDERING_OPTIONS,
  parseFoundingTableApplication,
} from "@/lib/marketing/founding-table-core";

const base = {
  restaurant: "Nashta",
  name: "Mary Garcia",
  phone: "(555) 123-4567",
  email: "mary@example.com",
  location: "Jersey City",
  ordering: "Servers take every order",
};

describe("parseFoundingTableApplication", () => {
  it("accepts the form's payload, trimming and lower-casing the email", () => {
    const parsed = parseFoundingTableApplication({
      ...base,
      restaurant: "  Nashta  ",
      email: "  Mary@Example.COM ",
      [HONEYPOT_FIELD]: "",
    });
    expect(parsed).toEqual({
      ok: true,
      honeypotTripped: false,
      value: { ...base, restaurant: "Nashta" },
    });
  });

  it("accepts every ordering option the form offers", () => {
    for (const ordering of ORDERING_OPTIONS) {
      const parsed = parseFoundingTableApplication({ ...base, ordering });
      expect(parsed.ok).toBe(true);
    }
  });

  it("refuses an ordering answer the form never offered", () => {
    const parsed = parseFoundingTableApplication({
      ...base,
      ordering: "Carrier pigeon",
    });
    expect(parsed.ok).toBe(false);
    if (!parsed.ok) {
      expect(parsed.error).toBe("Choose how guests order today.");
      expect(parsed.fieldErrors?.ordering).toBeDefined();
    }
  });

  it("refuses a malformed email", () => {
    for (const email of ["", "mary", "mary@", "mary@example", "@example.com"]) {
      const parsed = parseFoundingTableApplication({ ...base, email });
      expect(parsed.ok).toBe(false);
    }
  });

  it("refuses missing and over-long fields", () => {
    expect(
      parseFoundingTableApplication({ ...base, restaurant: "   " }).ok,
    ).toBe(false);
    expect(
      parseFoundingTableApplication({
        ...base,
        restaurant: "x".repeat(121),
      }).ok,
    ).toBe(false);
    expect(
      parseFoundingTableApplication({ ...base, name: "x".repeat(101) }).ok,
    ).toBe(false);
    expect(
      parseFoundingTableApplication({ ...base, location: "x".repeat(121) }).ok,
    ).toBe(false);
    expect(
      parseFoundingTableApplication({
        ...base,
        email: `${"x".repeat(245)}@example.com`,
      }).ok,
    ).toBe(false);
  });

  it("refuses a phone without enough digits, keeps one with an extension", () => {
    expect(parseFoundingTableApplication({ ...base, phone: "123" }).ok).toBe(
      false,
    );
    expect(
      parseFoundingTableApplication({ ...base, phone: "call me maybe" }).ok,
    ).toBe(false);
    const parsed = parseFoundingTableApplication({
      ...base,
      phone: "+1 (555) 123-4567 x12",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.value.phone).toBe("+1 (555) 123-4567 x12");
  });

  it("refuses control characters that could reach an email header", () => {
    const parsed = parseFoundingTableApplication({
      ...base,
      restaurant: "Nashta\r\nBcc: someone@example.com",
    });
    expect(parsed.ok).toBe(false);
  });

  it("refuses unknown keys and non-object payloads", () => {
    expect(
      parseFoundingTableApplication({ ...base, status: "accepted" }).ok,
    ).toBe(false);
    expect(parseFoundingTableApplication(null).ok).toBe(false);
    expect(parseFoundingTableApplication("Nashta").ok).toBe(false);
    expect(parseFoundingTableApplication([base]).ok).toBe(false);
    expect(parseFoundingTableApplication({}).ok).toBe(false);
  });

  it("flags a filled honeypot without failing validation", () => {
    const parsed = parseFoundingTableApplication({
      ...base,
      [HONEYPOT_FIELD]: "https://spam.example",
    });
    expect(parsed.ok).toBe(true);
    if (parsed.ok) {
      expect(parsed.honeypotTripped).toBe(true);
      // The honeypot never reaches the stored value.
      expect(parsed.value).toEqual(base);
    }
  });

  it("accepts a payload with no honeypot field at all", () => {
    const parsed = parseFoundingTableApplication(base);
    expect(parsed.ok).toBe(true);
    if (parsed.ok) expect(parsed.honeypotTripped).toBe(false);
  });
});
