import { describe, expect, it } from "vitest";
import {
  birthdayLabel,
  formatBirthdayMd,
  normalizePhoneToE164,
  parseGuestCapture,
} from "@/lib/guests/capture-core";

describe("normalizePhoneToE164", () => {
  it("reads a US number however it is punctuated", () => {
    expect(normalizePhoneToE164("(555) 123-4567")).toBe("+15551234567");
    expect(normalizePhoneToE164("555-123-4567")).toBe("+15551234567");
    expect(normalizePhoneToE164("5551234567")).toBe("+15551234567");
    expect(normalizePhoneToE164("1 555 123 4567")).toBe("+15551234567");
  });

  it("honours an explicit country code as written", () => {
    expect(normalizePhoneToE164("+44 20 7946 0958")).toBe("+442079460958");
    expect(normalizePhoneToE164("+91 98765 43210")).toBe("+919876543210");
    expect(normalizePhoneToE164("+1 (555) 123-4567")).toBe("+15551234567");
  });

  it("refuses numbers it cannot read instead of guessing", () => {
    expect(normalizePhoneToE164("")).toBeNull();
    expect(normalizePhoneToE164("12345")).toBeNull();
    expect(normalizePhoneToE164("555-1234")).toBeNull();
    expect(normalizePhoneToE164("call me maybe")).toBeNull();
    expect(normalizePhoneToE164("+123")).toBeNull();
    // 11 digits not starting with 1 is not a US number it can assume.
    expect(normalizePhoneToE164("55512345678")).toBeNull();
  });
});

describe("formatBirthdayMd", () => {
  it("formats a real date", () => {
    expect(formatBirthdayMd(3, 14)).toBe("03-14");
    expect(formatBirthdayMd(12, 25)).toBe("12-25");
    // No year is collected, so a leap-day birthday is storable.
    expect(formatBirthdayMd(2, 29)).toBe("02-29");
  });

  it("refuses dates that do not exist", () => {
    expect(formatBirthdayMd(2, 30)).toBeNull();
    expect(formatBirthdayMd(4, 31)).toBeNull();
    expect(formatBirthdayMd(13, 1)).toBeNull();
    expect(formatBirthdayMd(0, 10)).toBeNull();
    expect(formatBirthdayMd(6, 0)).toBeNull();
  });
});

describe("parseGuestCapture", () => {
  const base = {
    name: "Mary Garcia",
    phone: "(555) 123-4567",
    email: "",
    birthdayMonth: undefined,
    birthdayDay: undefined,
    smsConsent: false,
    emailConsent: false,
  };

  it("accepts the minimum: a name and a phone", () => {
    const result = parseGuestCapture(base);
    expect(result).toEqual({
      ok: true,
      value: {
        name: "Mary Garcia",
        phoneE164: "+15551234567",
        email: null,
        birthdayMd: null,
        smsConsent: false,
        emailConsent: false,
      },
    });
  });

  it("normalises the optional fields when they are given", () => {
    const result = parseGuestCapture({
      ...base,
      email: "  Mary@Example.COM ",
      birthdayMonth: 3,
      birthdayDay: 14,
      smsConsent: true,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.email).toBe("mary@example.com");
    expect(result.value.birthdayMd).toBe("03-14");
    expect(result.value.smsConsent).toBe(true);
    expect(result.value.emailConsent).toBe(false);
  });

  it("never upgrades a non-true consent into consent", () => {
    const result = parseGuestCapture({
      ...base,
      smsConsent: "yes",
      emailConsent: 1,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.value.smsConsent).toBe(false);
    expect(result.value.emailConsent).toBe(false);
  });

  it("refuses a bad phone, a bad email, and half a birthday", () => {
    expect(parseGuestCapture({ ...base, phone: "123" }).ok).toBe(false);
    expect(parseGuestCapture({ ...base, email: "not-an-email" }).ok).toBe(
      false,
    );
    expect(parseGuestCapture({ ...base, birthdayMonth: 3 }).ok).toBe(false);
    expect(
      parseGuestCapture({ ...base, birthdayMonth: 2, birthdayDay: 30 }).ok,
    ).toBe(false);
    expect(parseGuestCapture({ ...base, name: "  " }).ok).toBe(false);
  });
});

describe("birthdayLabel", () => {
  it("reads a stored birthday the way a person would say it", () => {
    expect(birthdayLabel("03-14")).toBe("Mar 14");
    expect(birthdayLabel("12-25")).toBe("Dec 25");
    expect(birthdayLabel(null)).toBeNull();
    expect(birthdayLabel("99-99")).toBeNull();
  });
});
