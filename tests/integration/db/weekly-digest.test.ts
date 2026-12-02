// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import { addMember, fullOrderFixture } from "./helpers";

/**
 * The Monday digest (20261208090000), against the real migration: the
 * week's numbers come from the rows themselves in the restaurant's own
 * week, compared with the week before; each owner controls their own
 * opt-out; the email is claimed once per owner per week; and the
 * numbers are the service role's alone.
 */
describe("weekly owner digest", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  /** The Monday that began the restaurant's current local week. */
  async function thisMonday(restaurantId: string): Promise<string> {
    const { rows } = await db.admin.query<{ d: string }>(
      `select (date_trunc('week', now() at time zone r.timezone))::date::text as d
       from public.restaurants r where r.id = $1;`,
      [restaurantId],
    );
    return rows[0].d;
  }

  const digest = (restaurantId: string, weekStart: string) =>
    db.asServiceRole(async (c) => {
      const { rows } = await c.query(
        "select * from public.get_weekly_digest($1, $2::date);",
        [restaurantId, weekStart],
      );
      return rows[0] as Record<string, unknown>;
    });

  it("counts the week's orders, value, dishes and feedback, against the week before", async () => {
    const f = await fullOrderFixture(db);
    const monday = await thisMonday(f.restaurantId);
    // Another restaurant's order is never counted here.
    await fullOrderFixture(db);
    const week = await digest(f.restaurantId, monday);
    expect(week).toMatchObject({
      order_count: 1,
      prev_order_count: 0,
      cancelled_count: 0,
      feedback_count: 0,
      avg_rating: null,
      guests_new: 0,
      review_asks_sent: 0,
      owner_alerts: 0,
      ai_incidents: 0,
    });
    expect(Number(week.order_value)).toBeGreaterThan(0);
    expect(week.top_items).toEqual([expect.objectContaining({ quantity: 1 })]);

    await db.admin.query(
      "update public.orders set created_at = created_at - interval '7 days' where id = $1;",
      [f.orderId],
    );
    const after = await digest(f.restaurantId, monday);
    expect(after).toMatchObject({ order_count: 0, prev_order_count: 1 });
  });

  it("counts new and returning guests", async () => {
    const f = await fullOrderFixture(db);
    const monday = await thisMonday(f.restaurantId);
    await db.asUser(f.customerUserId, (c) =>
      c.query("select public.capture_guest($1, $2, $3, null, false, true);", [
        "Mary",
        "+15550009999",
        "mary@example.com",
      ]),
    );
    expect(await digest(f.restaurantId, monday)).toMatchObject({
      guests_new: 1,
      guests_returning: 0,
    });
    // Seen before this week, and visited during it: returning.
    await db.admin.query(
      "update public.guests set first_seen_at = now() - interval '30 days' where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect(await digest(f.restaurantId, monday)).toMatchObject({
      guests_new: 0,
      guests_returning: 1,
    });
  });

  it("each owner's opt-out is their own, and the recipient list honours it", async () => {
    const f = await fullOrderFixture(db);
    const coOwner = await db.createAuthUser("co@example.com");
    await addMember(db, f.restaurantId, coOwner, "owner");
    const recipients = () =>
      db.asServiceRole(async (c) => {
        const { rows } = await c.query<{ user_id: string }>(
          "select user_id from public.get_owner_email_recipients($1, 'weekly_digest');",
          [f.restaurantId],
        );
        return rows.map((r) => r.user_id).sort();
      });
    expect(await recipients()).toEqual([f.staffUserId, coOwner].sort());
    await db.asUser(coOwner, (c) =>
      c.query("select public.set_my_weekly_digest_email($1, false);", [
        f.restaurantId,
      ]),
    );
    expect(await recipients()).toEqual([f.staffUserId]);
    const stranger = await db.createAuthUser();
    await expect(
      db.asUser(stranger, (c) =>
        c.query("select public.set_my_weekly_digest_email($1, false);", [
          f.restaurantId,
        ]),
      ),
    ).rejects.toThrow("EMAIL_PREFS_NOT_A_MEMBER");
  });

  it("is claimed once per owner per week", async () => {
    const f = await fullOrderFixture(db);
    const insert = () =>
      db.asServiceRole((c) =>
        c.query(
          `insert into public.email_dispatches (restaurant_id, kind, dedupe_key, recipient_user_id)
           values ($1, 'weekly_digest', '2026-11-23', $2);`,
          [f.restaurantId, f.staffUserId],
        ),
      );
    await insert();
    await expect(insert()).rejects.toThrow(/email_dispatches_once/);
  });

  it("the week's numbers are the service role's alone", async () => {
    const f = await fullOrderFixture(db);
    await expect(
      db.asUser(f.staffUserId, (c) =>
        c.query("select * from public.get_weekly_digest($1, current_date);", [
          f.restaurantId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      db.asAnon((c) =>
        c.query("select * from public.get_weekly_digest($1, current_date);", [
          f.restaurantId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
