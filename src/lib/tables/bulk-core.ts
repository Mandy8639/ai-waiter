import { z } from "zod";

/**
 * Creating a dining room's tables in one go ("1 to 14") instead of one form
 * per table. Pure: unit-tested in tests/unit/tables-bulk.test.ts.
 */

/** One form shouldn't fill a room by typo; a bigger one can do it twice. */
export const MAX_TABLES_AT_ONCE = 60;

const tableNo = z.coerce
  .number({ error: "Enter a whole number." })
  .int("Enter a whole number.")
  .min(1, "Start from 1 or higher.")
  .max(999, "Use a number up to 999.");

export const tableRangeSchema = z
  .object({ from: tableNo, to: tableNo })
  .refine((r) => r.to >= r.from, {
    path: ["to"],
    error: "This should be the higher number.",
  })
  .refine((r) => r.to - r.from < MAX_TABLES_AT_ONCE, {
    path: ["to"],
    error: `Add up to ${MAX_TABLES_AT_ONCE} tables at a time.`,
  });

/**
 * The numbers to create: those in the range that aren't already a table.
 * "Table 5" typed by hand as "05" is still table 5.
 */
export function tablesToCreate(
  range: { from: number; to: number },
  existing: readonly string[],
): string[] {
  const taken = new Set(existing.map((n) => n.trim().replace(/^0+(?=\d)/, "")));
  const numbers: string[] = [];
  for (let n = range.from; n <= range.to; n++) {
    if (!taken.has(String(n))) numbers.push(String(n));
  }
  return numbers;
}

/** Table numbers are text ("12", "Patio 2"), and people count 2 before 10. */
export function byTableNumber(
  a: { table_number: string },
  b: { table_number: string },
): number {
  return a.table_number.localeCompare(b.table_number, undefined, {
    numeric: true,
  });
}
