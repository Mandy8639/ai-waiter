import { describe, expect, it } from "vitest";
import {
  byTableNumber,
  tableRangeSchema,
  tablesToCreate,
} from "@/lib/tables/bulk-core";

const parse = (from: unknown, to: unknown) =>
  tableRangeSchema.safeParse({ from, to });

describe("adding several tables", () => {
  it("creates the range, skipping tables that exist", () => {
    expect(tablesToCreate({ from: 1, to: 5 }, ["2", "04", "Patio 1"])).toEqual([
      "1",
      "3",
      "5",
    ]);
    expect(tablesToCreate({ from: 1, to: 2 }, ["1", "2"])).toEqual([]);
  });

  it("accepts what a form sends", () => {
    expect(parse("1", "14").data).toEqual({ from: 1, to: 14 });
    expect(parse("7", "7").success).toBe(true);
    expect(parse("1", "60").success).toBe(true);
  });

  it.each([
    ["5", "2"],
    ["1", "61"],
    ["0", "3"],
    ["1", ""],
    ["1", "2.5"],
    ["one", "3"],
    ["998", "1000"],
    [null, null],
  ])("refuses %s to %s", (from, to) => {
    expect(parse(from, to).success).toBe(false);
  });

  it("sorts tables the way people count them", () => {
    const sorted = ["10", "2", "Patio 1", "1"]
      .map((table_number) => ({ table_number }))
      .sort(byTableNumber);
    expect(sorted.map((t) => t.table_number)).toEqual([
      "1",
      "2",
      "10",
      "Patio 1",
    ]);
  });
});
