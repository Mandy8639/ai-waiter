// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import { addMember, fullOrderFixture, transitionOrderStatus } from "./helpers";

/**
 * Kitchen-delay alerts (20261207090000), against the real migration: an
 * order still pending/confirmed/preparing past the restaurant's
 * threshold is late; the scheduler's gate opens for it; it is claimed
 * for exactly one push; it stops being late when it moves on; the
 * setting can turn it off; and only the restaurant's members can see
 * which of its orders are late.
 */
describe("kitchen-delay alerts", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  const age = (orderId: string, minutes: number) =>
    db.admin.query(
      "update public.orders set created_at = now() - make_interval(mins => $2) where id = $1;",
      [orderId, minutes],
    );

  const claim = () =>
    db.asServiceRole(async (c) => {
      const { rows } = await c.query<{
        order_id: string;
        minutes_waiting: number;
      }>("select * from public.claim_kitchen_delays();");
      return rows;
    });

  const due = () =>
    db.asServiceRole(async (c) => {
      const { rows } = await c.query<{ due: boolean }>(
        "select public.order_rings_due() as due;",
      );
      return rows[0].due;
    });

  const late = (userId: string, restaurantId: string) =>
    db.asUser(userId, async (c) => {
      const { rows } = await c.query<{
        order_id: string;
        minutes_waiting: number;
        threshold_minutes: number;
      }>("select * from public.get_late_kitchen_orders($1);", [restaurantId]);
      return rows;
    });

  it("an accepted order past 25 minutes is late, claimed for one push, and the gate closes after", async () => {
    await claim(); // drain anything earlier tests left
    const f = await fullOrderFixture(db);
    await transitionOrderStatus(db, f.staffUserId, f.orderId, "confirmed");
    await age(f.orderId, 20);
    expect(await late(f.staffUserId, f.restaurantId)).toEqual([]);

    await age(f.orderId, 26);
    expect(await late(f.staffUserId, f.restaurantId)).toEqual([
      expect.objectContaining({
        order_id: f.orderId,
        minutes_waiting: 26,
        threshold_minutes: 25,
      }),
    ]);
    expect(await due()).toBe(true);

    const first = await claim();
    expect(first.map((r) => r.order_id)).toContain(f.orderId);
    expect(await claim()).toEqual([]);
    const { rows } = await db.admin.query<{ n: number }>(
      "select count(*)::int as n from public.push_dispatches where kind = 'kitchen_delay' and source_id = $1;",
      [f.orderId],
    );
    expect(rows[0].n).toBe(1);
    expect(await due()).toBe(false);
  });

  it("stops being late when it's ready; was never late if cancelled", async () => {
    const f = await fullOrderFixture(db);
    await transitionOrderStatus(db, f.staffUserId, f.orderId, "confirmed");
    await transitionOrderStatus(db, f.staffUserId, f.orderId, "preparing");
    await age(f.orderId, 40);
    expect(await late(f.staffUserId, f.restaurantId)).toHaveLength(1);
    await transitionOrderStatus(db, f.staffUserId, f.orderId, "ready");
    expect(await late(f.staffUserId, f.restaurantId)).toEqual([]);

    const g = await fullOrderFixture(db);
    await transitionOrderStatus(db, g.staffUserId, g.orderId, "cancelled");
    await age(g.orderId, 40);
    expect(await late(g.staffUserId, g.restaurantId)).toEqual([]);
  });

  it("a pickup order counts from its ticket release, not when it was ordered", async () => {
    const f = await fullOrderFixture(db);
    await age(f.orderId, 180);
    // Fixture only: an order's fulfillment is immutable after creation
    // (a trigger), so the pickup fields are set with triggers paused, as
    // if it had been placed at a pickup counter.
    await db.admin.exec("set session_replication_role = replica;");
    await db.admin.query(
      `update public.orders set fulfillment = 'pickup', pickup_at = now() + interval '5 minutes',
         pickup_name = 'Mary', ticket_release_at = now() - interval '10 minutes' where id = $1;`,
      [f.orderId],
    );
    await db.admin.exec("set session_replication_role = origin;");
    expect(await late(f.staffUserId, f.restaurantId)).toEqual([]);
    await db.admin.exec("set session_replication_role = replica;");
    await db.admin.query(
      "update public.orders set ticket_release_at = now() - interval '30 minutes' where id = $1;",
      [f.orderId],
    );
    await db.admin.exec("set session_replication_role = origin;");
    expect(
      (await late(f.staffUserId, f.restaurantId)).map((r) => r.minutes_waiting),
    ).toEqual([30]);
  });

  it("the owner's threshold applies, 0 turns it off, and the range is enforced", async () => {
    const f = await fullOrderFixture(db);
    await age(f.orderId, 12);
    await db.asUser(f.staffUserId, (c) =>
      c.query(
        "update public.restaurant_settings set kitchen_delay_minutes = 10 where restaurant_id = $1;",
        [f.restaurantId],
      ),
    );
    expect(await late(f.staffUserId, f.restaurantId)).toHaveLength(1);
    await db.asUser(f.staffUserId, (c) =>
      c.query(
        "update public.restaurant_settings set kitchen_delay_minutes = 0 where restaurant_id = $1;",
        [f.restaurantId],
      ),
    );
    expect(await late(f.staffUserId, f.restaurantId)).toEqual([]);
    const claimed = await claim();
    expect(claimed.map((r) => r.order_id)).not.toContain(f.orderId);
    await expect(
      db.admin.query(
        "update public.restaurant_settings set kitchen_delay_minutes = 3 where restaurant_id = $1;",
        [f.restaurantId],
      ),
    ).rejects.toThrow(/kitchen_delay_minutes_valid/);
  });

  it("ignores orders from more than six hours ago", async () => {
    const f = await fullOrderFixture(db);
    await age(f.orderId, 7 * 60);
    expect(await late(f.staffUserId, f.restaurantId)).toEqual([]);
  });

  it("members see their own restaurant's late orders; nobody else does", async () => {
    const f = await fullOrderFixture(db);
    await age(f.orderId, 30);
    const kitchen = await db.createAuthUser();
    await addMember(db, f.restaurantId, kitchen, "kitchen");
    expect(await late(kitchen, f.restaurantId)).toHaveLength(1);

    const other = await fullOrderFixture(db);
    await expect(late(other.staffUserId, f.restaurantId)).rejects.toThrow(
      "KITCHEN_DELAY_FORBIDDEN",
    );
    await expect(late(f.customerUserId, f.restaurantId)).rejects.toThrow(
      "KITCHEN_DELAY_FORBIDDEN",
    );
    await expect(
      db.asAnon((c) =>
        c.query("select * from public.get_late_kitchen_orders($1);", [
          f.restaurantId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
    for (const sql of [
      "select * from public.claim_kitchen_delays();",
      "select * from public.kitchen_late_orders(null);",
    ]) {
      await expect(
        db.asUser(f.staffUserId, (c) => c.query(sql)),
      ).rejects.toThrow(/permission denied/i);
    }
  });
});
