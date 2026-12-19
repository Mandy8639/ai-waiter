import { describe, expect, it } from "vitest";

import { GSTIN_PATTERN, gstSplit, taxForSubtotal } from "@/lib/orders/gst";

describe("GSTIN pattern", () => {
  it("accepts a well-formed GSTIN", () => {
    expect(GSTIN_PATTERN.test("27ABCDE1234F1Z5")).toBe(true);
    expect(GSTIN_PATTERN.test("29AAKCS1234A1ZA")).toBe(true);
  });

  it("rejects malformed values", () => {
    expect(GSTIN_PATTERN.test("27ABCDE1234F1Z")).toBe(false); // too short
    expect(GSTIN_PATTERN.test("27abcde1234f1z5")).toBe(false); // lowercase
    expect(GSTIN_PATTERN.test("ABCDE1234F")).toBe(false); // a PAN, not a GSTIN
    expect(GSTIN_PATTERN.test("")).toBe(false);
  });
});

describe("taxForSubtotal", () => {
  it("adds tax on top in the exclusive convention", () => {
    expect(taxForSubtotal(160, 0.05, false)).toEqual({
      taxAmount: 8,
      total: 168,
    });
  });

  it("extracts the tax under GST-inclusive pricing", () => {
    // 160 × 5/105 = 7.619… rounds to 7.62; the guest still pays 160.
    expect(taxForSubtotal(160, 0.05, true)).toEqual({
      taxAmount: 7.62,
      total: 160,
    });
  });

  it("is zero-tax safe in both conventions", () => {
    expect(taxForSubtotal(160, 0, true)).toEqual({ taxAmount: 0, total: 160 });
    expect(taxForSubtotal(160, 0, false)).toEqual({ taxAmount: 0, total: 160 });
  });
});

describe("gstSplit", () => {
  it("halves an even amount", () => {
    expect(gstSplit(8)).toEqual({ cgst: 4, sgst: 4 });
  });

  it("gives the odd paisa to CGST so the halves sum exactly", () => {
    expect(gstSplit(8.01)).toEqual({ cgst: 4.01, sgst: 4 });
    expect(gstSplit(0.01)).toEqual({ cgst: 0.01, sgst: 0 });
    const split = gstSplit(7.62);
    expect(split.cgst + split.sgst).toBeCloseTo(7.62, 2);
  });
});
