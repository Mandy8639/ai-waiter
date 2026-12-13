// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import {
  addCartItem,
  addMember,
  createCart,
  createCategory,
  createCustomerSession,
  createMenuItem,
  createRestaurant,
  createTable,
  submitOrder,
  transitionOrderStatus,
} from "./helpers";

/**
 * The served points guard (20261212090000): the loyalty-points block
 * inside transition_order_status() runs inside its own exception
 * sub-block, so a failure in the bookkeeping can never roll back the
 * serve itself. Proven by sabotage: a trigger that makes every
 * guest_point_events insert raise — the order still serves, the
 * history row still lands, and only the points are skipped. With the
 * trigger gone, points credit exactly as before.
 */

const PHONE = "+15551234567";
let keyCounter = 0;
const key = () => `points-guard-test-${Date.now()}-${++keyCounter}`;

describe("transition_order_status served points guard", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  async function fixture() {
    const restaurantId = await createRestaurant(db);
    const ownerId = await db.createAuthUser();
    await addMember(db, restaurantId, ownerId, "owner");
    const mainsId = await createCategory(db, restaurantId, "Mains");
    const mainId = await createMenuItem(db, restaurantId, mainsId, {
      name: "Butter Chicken",
      price: 20,
    });
    const tableId = await createTable(db, restaurantId);
    const { userId, sessionId } = await createCustomerSession(
      db,
      restaurantId,
      tableId,
    );
    // A captured guest is what arms the points block at serve time.
    await db.asUser(userId, (c) =>
      c.query("select public.capture_guest($1, $2, $3, $4, $5, $6);", [
        "Mary Garcia",
        PHONE,
        "mary@example.com",
        null,
        false,
        true,
      ]),
    );
    return { restaurantId, ownerId, mainId, userId, sessionId };
  }

  async function placeOrder(
    f: Awaited<ReturnType<typeof fixture>>,
  ): Promise<string> {
    const cartId = await createCart(db, f.restaurantId, f.sessionId);
    await addCartItem(db, f.userId, cartId, f.restaurantId, f.mainId, {
      unitPrice: 20,
    });
    const order = await submitOrder(db, f.userId, key());
    for (const next of ["confirmed", "preparing", "ready"]) {
      await transitionOrderStatus(db, f.ownerId, order.id, next);
    }
    return order.id;
  }

  const guestPoints = async (restaurantId: string) => {
    const { rows } = await db.admin.query<{ points: number }>(
      "select points from public.guests where restaurant_id = $1 and phone_e164 = $2;",
      [restaurantId, PHONE],
    );
    return rows[0]?.points;
  };

  const pointEvents = async (orderId: string) => {
    const { rows } = await db.admin.query<{ points: number }>(
      "select points from public.guest_point_events where order_id = $1;",
      [orderId],
    );
    return rows;
  };

  it("still credits points on serve when the points block is healthy", async () => {
    const f = await fixture();
    const orderId = await placeOrder(f);
    await transitionOrderStatus(db, f.ownerId, orderId, "served");
    expect(await pointEvents(orderId)).toEqual([{ points: 20 }]);
    expect(await guestPoints(f.restaurantId)).toBe(20);
  });

  it("serves the order even when the points insert blows up", async () => {
    const f = await fixture();
    const orderId = await placeOrder(f);

    // Sabotage: every points insert raises, as a drifted points table
    // or an unforeseen constraint would. (One statement per query:
    // PGlite speaks the prepared-statement protocol.)
    await db.admin.query(`
      create or replace function public.test_fail_points_insert()
      returns trigger language plpgsql as $$
      begin
        raise exception 'TEST_POINTS_FAILURE';
      end;
      $$;
    `);
    await db.admin.query(`
      create trigger test_fail_points_insert
        before insert on public.guest_point_events
        for each row execute function public.test_fail_points_insert();
    `);
    try {
      // The serve itself must not throw.
      const served = await transitionOrderStatus(
        db,
        f.ownerId,
        orderId,
        "served",
      );
      expect(served.status).toBe("served");
    } finally {
      await db.admin.query(
        "drop trigger test_fail_points_insert on public.guest_point_events;",
      );
      await db.admin.query("drop function public.test_fail_points_insert();");
    }

    // The order and its audit trail landed; only the points were skipped.
    const { rows: orderRows } = await db.admin.query<{ status: string }>(
      "select status from public.orders where id = $1;",
      [orderId],
    );
    expect(orderRows[0].status).toBe("served");
    const { rows: history } = await db.admin.query<{ status: string }>(
      "select status from public.order_status_history where order_id = $1 and status = 'served';",
      [orderId],
    );
    expect(history).toHaveLength(1);
    expect(await pointEvents(orderId)).toEqual([]);
    expect(await guestPoints(f.restaurantId)).toBe(0);
  });
});
