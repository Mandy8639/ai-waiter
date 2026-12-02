// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import {
  addMember,
  createCustomerSession,
  createRestaurant,
  createTable,
} from "./helpers";

/**
 * Guest capture (Growth Suite A1, 20261203090000), against the real
 * migration: the caller's own session decides the restaurant, the same
 * phone at the same restaurant is always the same guest, a new sitting
 * is a new visit and a re-capture inside one sitting is not, the
 * restaurant's switch really switches it off, and a guest's contact
 * details are readable by that restaurant's owners and managers only —
 * never by another restaurant, never by staff or kitchen roles.
 */
describe("guest capture", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  const capture = (
    userId: string,
    overrides: Partial<{
      name: string;
      phone: string;
      email: string | null;
      birthday: string | null;
      sms: boolean;
      emailConsent: boolean;
    }> = {},
  ) =>
    db.asUser(userId, (c) =>
      c.query<{ capture_guest: string }>(
        "select public.capture_guest($1, $2, $3, $4, $5, $6) as capture_guest;",
        [
          overrides.name ?? "Mary Garcia",
          overrides.phone ?? "+15551234567",
          overrides.email ?? null,
          overrides.birthday ?? null,
          overrides.sms ?? false,
          overrides.emailConsent ?? false,
        ],
      ),
    );

  const guestRow = async (restaurantId: string, phone: string) => {
    const { rows } = await db.admin.query(
      `select name, email, birthday_md, sms_consent_at, email_consent_at,
              visit_count, points
       from public.guests
       where restaurant_id = $1 and phone_e164 = $2;`,
      [restaurantId, phone],
    );
    return rows[0] as
      | {
          name: string;
          email: string | null;
          birthday_md: string | null;
          sms_consent_at: string | null;
          email_consent_at: string | null;
          visit_count: number;
          points: number;
        }
      | undefined;
  };

  /** A restaurant with a table and a seated diner. */
  async function seatedDiner() {
    const restaurantId = await createRestaurant(db);
    const tableId = await createTable(db, restaurantId);
    const { userId, sessionId } = await createCustomerSession(
      db,
      restaurantId,
      tableId,
    );
    return { restaurantId, tableId, userId, sessionId };
  }

  it("records a capture against the session's own restaurant, as visit 1", async () => {
    const f = await seatedDiner();
    await capture(f.userId, {
      email: "mary@example.com",
      birthday: "03-14",
      sms: true,
    });

    const guest = await guestRow(f.restaurantId, "+15551234567");
    expect(guest).toBeDefined();
    expect(guest?.name).toBe("Mary Garcia");
    expect(guest?.email).toBe("mary@example.com");
    expect(guest?.birthday_md).toBe("03-14");
    expect(guest?.sms_consent_at).not.toBeNull();
    expect(guest?.email_consent_at).toBeNull();
    expect(guest?.visit_count).toBe(1);
    // Points exist for PR 2 and stay at 0 in this one.
    expect(guest?.points).toBe(0);
  });

  it("merges a second sitting with the same phone into the same guest", async () => {
    const f = await seatedDiner();
    await capture(f.userId, { name: "Mary G." });

    // A new sitting: a fresh session (a fresh anonymous identity, as a
    // returning diner's phone would have) at the same restaurant.
    const tableId = await createTable(db, f.restaurantId);
    const second = await createCustomerSession(db, f.restaurantId, tableId);
    await capture(second.userId, {
      name: "Mary Garcia",
      email: "mary@example.com",
    });

    const { rows } = await db.admin.query(
      "select count(*)::int as n from public.guests where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect((rows[0] as { n: number }).n).toBe(1);

    const guest = await guestRow(f.restaurantId, "+15551234567");
    expect(guest?.visit_count).toBe(2);
    // The newer details win where given; nothing given is lost.
    expect(guest?.name).toBe("Mary Garcia");
    expect(guest?.email).toBe("mary@example.com");
  });

  it("does not count a re-capture inside the same sitting as a new visit", async () => {
    const f = await seatedDiner();
    await capture(f.userId);
    await capture(f.userId, { email: "mary@example.com" });

    const guest = await guestRow(f.restaurantId, "+15551234567");
    expect(guest?.visit_count).toBe(1);
    expect(guest?.email).toBe("mary@example.com");
  });

  it("keeps the same phone at two restaurants as two guests", async () => {
    const a = await seatedDiner();
    const b = await seatedDiner();
    await capture(a.userId);
    await capture(b.userId);

    expect(await guestRow(a.restaurantId, "+15551234567")).toBeDefined();
    expect(await guestRow(b.restaurantId, "+15551234567")).toBeDefined();
  });

  it("refuses when the restaurant has switched capture off", async () => {
    const f = await seatedDiner();
    await db.admin.query(
      "update public.restaurant_settings set guest_capture_enabled = false where restaurant_id = $1;",
      [f.restaurantId],
    );
    await expect(capture(f.userId)).rejects.toThrow("GUEST_CAPTURE_DISABLED");
    expect(await guestRow(f.restaurantId, "+15551234567")).toBeUndefined();
  });

  it("refuses a caller with no active session", async () => {
    const stranger = await db.createAuthUser();
    await expect(capture(stranger)).rejects.toThrow("GUEST_CAPTURE_NO_SESSION");
  });

  it("reports state for the menu page: on, and whether this sitting captured", async () => {
    const f = await seatedDiner();
    const state = () =>
      db.asUser(f.userId, async (c) => {
        const { rows } = await c.query<{
          restaurant_id: string;
          enabled: boolean;
          captured: boolean;
        }>("select * from public.guest_capture_state();");
        return rows[0];
      });

    expect(await state()).toMatchObject({
      restaurant_id: f.restaurantId,
      enabled: true,
      captured: false,
    });
    await capture(f.userId);
    expect(await state()).toMatchObject({ enabled: true, captured: true });
  });

  it("lets only the restaurant's owners and managers read the Guest Book", async () => {
    const f = await seatedDiner();
    await capture(f.userId);

    const owner = await db.createAuthUser();
    await addMember(db, f.restaurantId, owner, "owner");
    const staff = await db.createAuthUser();
    await addMember(db, f.restaurantId, staff, "staff");
    const kitchen = await db.createAuthUser();
    await addMember(db, f.restaurantId, kitchen, "kitchen");
    const otherRestaurant = await createRestaurant(db);
    const otherOwner = await db.createAuthUser();
    await addMember(db, otherRestaurant, otherOwner, "owner");

    const seenBy = (userId: string) =>
      db.asUser(userId, async (c) => {
        const { rows } = await c.query(
          "select id from public.guests where restaurant_id = $1;",
          [f.restaurantId],
        );
        return rows;
      });

    expect(await seenBy(owner)).toHaveLength(1);
    expect(await seenBy(staff)).toHaveLength(0);
    expect(await seenBy(kitchen)).toHaveLength(0);
    expect(await seenBy(otherOwner)).toHaveLength(0);
    // The diner who captured cannot read the book either — including
    // their own row: it is the restaurant's list, not a profile page.
    expect(await seenBy(f.userId)).toHaveLength(0);
  });

  it("gives nobody a direct write path to the guests table", async () => {
    const f = await seatedDiner();
    await capture(f.userId);
    const owner = await db.createAuthUser();
    await addMember(db, f.restaurantId, owner, "owner");

    await expect(
      db.asUser(owner, (c) =>
        c.query(
          "insert into public.guests (restaurant_id, name, phone_e164) values ($1, 'Planted', '+15559999999');",
          [f.restaurantId],
        ),
      ),
    ).rejects.toThrow();
    // A DELETE with no policy behind it is not an error in Postgres —
    // it is a no-op. The denial is the 0 rows and the guest still being
    // there afterwards.
    const deleted = await db.asUser(f.userId, (c) =>
      c.query("delete from public.guests where restaurant_id = $1;", [
        f.restaurantId,
      ]),
    );
    expect(deleted.rowCount).toBe(0);
    expect(await guestRow(f.restaurantId, "+15551234567")).toBeDefined();
  });

  it("refuses anonymous callers at the function grants", async () => {
    await expect(
      db.asAnon((c) =>
        c.query(
          "select public.capture_guest('A', '+15551234567', null, null, false, false);",
        ),
      ),
    ).rejects.toThrow();
    await expect(
      db.asAnon((c) => c.query("select * from public.guest_capture_state();")),
    ).rejects.toThrow();
  });
});
