// @vitest-environment node
//
// Restaurant country + owner-controlled basic mode
// (supabase/migrations/20261220090000_restaurant_country_and_mode.sql).
//
// country had no writer in the app (the Razorpay panel's country = 'IN'
// gate was unreachable without manual SQL), and basic_mode could only be
// flipped by the platform. This suite proves the two new writers and the
// limits around them: the owner — and only the owner — can flip the mode,
// the billing-columns guard still refuses direct updates, and a mode flip
// never touches billing_exempt.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import { addMember, createRestaurant } from "./helpers";

let db: TestDb;

beforeAll(async () => {
  db = await createTestDb();
});

afterAll(async () => {
  await db?.close();
});

describe("create_restaurant country", () => {
  it("stores p_country when onboarding supplies it", async () => {
    const userId = await db.createAuthUser();
    const { rows } = await db.asUser(userId, (c) =>
      c.query<{ id: string; country: string | null }>(
        "select * from public.create_restaurant($1, $2, $3, $4, $5, $6);",
        ["Spice Route", "spice-route-in", null, "Asia/Kolkata", "INR", "IN"],
      ),
    );
    expect(rows[0].country).toBe("IN");
  });

  it("leaves country unset when p_country is omitted, as before", async () => {
    const userId = await db.createAuthUser();
    const { rows } = await db.asUser(userId, (c) =>
      c.query<{ id: string; country: string | null }>(
        "select * from public.create_restaurant($1, $2);",
        ["Plain Place", "plain-place-us"],
      ),
    );
    expect(rows[0].country).toBeNull();
  });
});

describe("set_basic_mode", () => {
  async function fixture() {
    const ownerId = await db.createAuthUser();
    const restaurantId = await createRestaurant(db, { basicMode: true });
    await addMember(db, restaurantId, ownerId, "owner");
    return { ownerId, restaurantId };
  }

  async function modeAndExempt(restaurantId: string) {
    const { rows } = await db.admin.query<{
      basic_mode: boolean;
      billing_exempt: boolean;
    }>(
      "select basic_mode, billing_exempt from public.restaurants where id = $1;",
      [restaurantId],
    );
    return rows[0];
  }

  it("lets the owner turn full mode on and basic mode back on", async () => {
    const { ownerId, restaurantId } = await fixture();

    await db.asUser(ownerId, (c) =>
      c.query("select public.set_basic_mode($1, $2);", [restaurantId, false]),
    );
    expect((await modeAndExempt(restaurantId)).basic_mode).toBe(false);

    await db.asUser(ownerId, (c) =>
      c.query("select public.set_basic_mode($1, $2);", [restaurantId, true]),
    );
    expect((await modeAndExempt(restaurantId)).basic_mode).toBe(true);
  });

  it("refuses a manager, a staff member and a non-member", async () => {
    const { restaurantId } = await fixture();
    const managerId = await db.createAuthUser();
    const staffId = await db.createAuthUser();
    const outsiderId = await db.createAuthUser();
    await addMember(db, restaurantId, managerId, "manager");
    await addMember(db, restaurantId, staffId, "staff");

    for (const userId of [managerId, staffId, outsiderId]) {
      await expect(
        db.asUser(userId, (c) =>
          c.query("select public.set_basic_mode($1, $2);", [
            restaurantId,
            false,
          ]),
        ),
      ).rejects.toThrow(/only the restaurant owner/);
    }
    expect((await modeAndExempt(restaurantId)).basic_mode).toBe(true);
  });

  it("never touches billing_exempt, whichever way the mode flips", async () => {
    const { ownerId, restaurantId } = await fixture();
    // The fixture helper creates restaurants with billing_exempt = false.
    expect((await modeAndExempt(restaurantId)).billing_exempt).toBe(false);

    await db.asUser(ownerId, (c) =>
      c.query("select public.set_basic_mode($1, $2);", [restaurantId, false]),
    );
    expect((await modeAndExempt(restaurantId)).billing_exempt).toBe(false);
  });

  it("the guard trigger still refuses a direct authenticated update", async () => {
    const { ownerId, restaurantId } = await fixture();
    await expect(
      db.asUser(ownerId, (c) =>
        c.query(
          "update public.restaurants set basic_mode = false where id = $1;",
          [restaurantId],
        ),
      ),
    ).rejects.toThrow(/RESTAURANT_BILLING_COLUMNS_READ_ONLY/);
    expect((await modeAndExempt(restaurantId)).basic_mode).toBe(true);
  });
});
