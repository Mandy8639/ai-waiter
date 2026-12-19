/**
 * India's GST arithmetic for the guest bill, kept pure so it can be
 * tested directly (the codebase's extract-the-core convention).
 *
 * Two pricing conventions exist in Indian restaurants: tax added on
 * top of the menu price (the model Tableside started with), and
 * GST-inclusive pricing, where the printed price already contains the
 * tax and the bill shows how much of it is tax. The database
 * (submit_order) is authoritative for the totals; the functions here
 * mirror it for the cart display and split the tax for display.
 */

/** The GSTIN shape the database constraint enforces (20261219090000). */
export const GSTIN_PATTERN = /^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$/;

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

/**
 * Tax and total for a subtotal, mirroring submit_order() exactly:
 * exclusive rounds subtotal × rate and adds it on top; inclusive
 * extracts round(subtotal × rate / (1 + rate)) and the total stays
 * the subtotal (the service charge, where one exists, is the
 * database's own addition and not modelled here).
 */
export function taxForSubtotal(
  subtotal: number,
  taxRate: number,
  inclusive: boolean,
): { taxAmount: number; total: number } {
  if (inclusive) {
    const taxAmount =
      taxRate > 0 ? round2((subtotal * taxRate) / (1 + taxRate)) : 0;
    return { taxAmount, total: subtotal };
  }
  const taxAmount = round2(subtotal * taxRate);
  return { taxAmount, total: subtotal + taxAmount };
}

/**
 * The CGST/SGST halves of a GST amount. GST is levied as two equal
 * halves (central + state); when the amount splits to an odd paisa,
 * the extra paisa goes to CGST, so the halves always sum exactly to
 * the tax. Computed in minor units so no fraction is invented.
 */
export function gstSplit(taxAmount: number): { cgst: number; sgst: number } {
  const minor = Math.round(taxAmount * 100);
  const cgstMinor = Math.ceil(minor / 2);
  return { cgst: cgstMinor / 100, sgst: (minor - cgstMinor) / 100 };
}
