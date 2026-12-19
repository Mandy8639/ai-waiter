// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";

import { createTestDb, type TestDb } from "./setup";
import { addCartItem, fullCustomerFixture, submitOrder } from "./helpers";

/**
 * India GST (migration 20261219090000): the GSTIN format constraint,
 * the gst_inclusive default, and submit_order()'s two tax conventions
 * — exclusive adds tax on top (every existing restaurant), inclusive
 * extracts it from the menu total.
 */
describe("GSTIN and GST-inclusive pricing", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  }, 120_000);

  async function setGst(
    restaurantId: string,
    fields: { taxRate?: number; gstin?: string | null; inclusive?: boolean },
  ) {
    await db.admin.query(
      `update public.restaurants
          set tax_rate = coalesce($2, tax_rate),
              gstin = $3,
              gst_inclusive = coalesce($4, gst_inclusive)
        where id = $1`,
      [
        restaurantId,
        fields.taxRate ?? null,
        fields.gstin ?? null,
        fields.inclusive ?? null,
      ],
    );
  }

  it("accepts a well-formed GSTIN and defaults gst_inclusive to false", async () => {
    const f = await fullCustomerFixture(db);
    await setGst(f.restaurantId, { gstin: "27ABCDE1234F1Z5" });
    const { rows } = await db.admin.query<{
      gstin: string | null;
      gst_inclusive: boolean;
    }>("select gstin, gst_inclusive from public.restaurants where id = $1", [
      f.restaurantId,
    ]);
    expect(rows[0].gstin).toBe("27ABCDE1234F1Z5");
    expect(rows[0].gst_inclusive).toBe(false);
  });

  it("rejects a malformed GSTIN at the database", async () => {
    const f = await fullCustomerFixture(db);
    await expect(
      db.admin.query(
        "update public.restaurants set gstin = '12345' where id = $1",
        [f.restaurantId],
      ),
    ).rejects.toThrow();
  });

  it("exclusive pricing (the default) adds tax on top, unchanged", async () => {
    const f = await fullCustomerFixture(db);
    await setGst(f.restaurantId, { taxRate: 0.05 });
    // submit_order re-prices from the menu, so the dish itself costs 160.
    await db.admin.query(
      "update public.menu_items set price = 160 where id = $1",
      [f.menuItemId],
    );
    await addCartItem(db, f.userId, f.cartId, f.restaurantId, f.menuItemId, {
      unitPrice: 160,
    });
    const order = await submitOrder(db, f.userId, "gst-exclusive-1");
    expect(Number(order.subtotal)).toBe(160);
    expect(Number(order.tax)).toBe(8);
    expect(Number(order.total)).toBe(168);
  });

  it("GST-inclusive pricing extracts the tax and keeps the total at the menu price", async () => {
    const f = await fullCustomerFixture(db);
    await setGst(f.restaurantId, {
      taxRate: 0.05,
      gstin: "27ABCDE1234F1Z5",
      inclusive: true,
    });
    await db.admin.query(
      "update public.menu_items set price = 160 where id = $1",
      [f.menuItemId],
    );
    await addCartItem(db, f.userId, f.cartId, f.restaurantId, f.menuItemId, {
      unitPrice: 160,
    });
    const order = await submitOrder(db, f.userId, "gst-inclusive-1");
    expect(Number(order.subtotal)).toBe(160);
    // 160 × 5/105 = 7.619… → 7.62, recorded but not added on top.
    expect(Number(order.tax)).toBe(7.62);
    expect(Number(order.total)).toBe(160);
  });
});
