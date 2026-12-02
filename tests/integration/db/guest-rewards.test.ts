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
 * Welcome reward & loyalty points (Growth Suite A2, 20261204090000),
 * against the real migration: a captured guest gets one unguessable
 * code for the owner's chosen free item, good for 14 days; the code
 * attaches to a cart with the phone it was issued to, prices its dish
 * off the order inside submit_order() (never before), burns in the
 * same transaction as the order, and refuses — used, expired, another
 * restaurant's, another guest's — with a sentence the diner can act
 * on. Points land when an order is served, never when it is cancelled,
 * at the owner's rate, once per order however the status was reached.
 */

const PHONE = "+15551234567";
let keyCounter = 0;
const key = () => `reward-test-${Date.now()}-${++keyCounter}`;

interface IssuedRow {
  code: string;
  expires_at: string;
  reward_label: string;
  guest_email: string | null;
  email_consent: boolean;
  restaurant_name: string;
  freshly_issued: boolean;
}

describe("guest rewards", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  const capture = (userId: string, phone = PHONE) =>
    db.asUser(userId, (c) =>
      c.query("select public.capture_guest($1, $2, $3, $4, $5, $6);", [
        "Mary Garcia",
        phone,
        "mary@example.com",
        null,
        false,
        true,
      ]),
    );

  const issue = (userId: string) =>
    db.asUser(userId, async (c) => {
      const { rows } = await c.query<IssuedRow>(
        "select * from public.issue_welcome_reward();",
      );
      return rows[0];
    });

  const apply = (userId: string, code: string, phone = PHONE) =>
    db.asUser(userId, (c) =>
      c.query("select * from public.apply_reward_code($1, $2);", [code, phone]),
    );

  const codeRow = async (restaurantId: string, code: string) => {
    const { rows } = await db.admin.query(
      `select status, redeemed_order_id from public.guest_reward_codes
       where restaurant_id = $1 and code = $2;`,
      [restaurantId, code],
    );
    return rows[0] as
      { status: string; redeemed_order_id: string | null } | undefined;
  };

  const guestPoints = async (restaurantId: string, phone = PHONE) => {
    const { rows } = await db.admin.query<{ points: number }>(
      "select points from public.guests where restaurant_id = $1 and phone_e164 = $2;",
      [restaurantId, phone],
    );
    return rows[0]?.points;
  };

  /**
   * A restaurant whose reward is one named dish ($12), with a $20 main
   * in another category, an owner, and one seated diner.
   */
  async function rewardFixture() {
    const restaurantId = await createRestaurant(db);
    const ownerId = await db.createAuthUser();
    await addMember(db, restaurantId, ownerId, "owner");
    const appsId = await createCategory(db, restaurantId, "Appetizers");
    const mainsId = await createCategory(db, restaurantId, "Mains");
    const dishId = await createMenuItem(db, restaurantId, appsId, {
      name: "Garlic Naan",
      price: 12,
    });
    const mainId = await createMenuItem(db, restaurantId, mainsId, {
      name: "Butter Chicken",
      price: 20,
    });
    await db.admin.query(
      `update public.restaurant_settings
       set welcome_reward_kind = 'dish', welcome_reward_menu_item_id = $2
       where restaurant_id = $1;`,
      [restaurantId, dishId],
    );
    const tableId = await createTable(db, restaurantId);
    const { userId, sessionId } = await createCustomerSession(
      db,
      restaurantId,
      tableId,
    );
    return {
      restaurantId,
      ownerId,
      appsId,
      mainsId,
      dishId,
      mainId,
      tableId,
      userId,
      sessionId,
    };
  }

  /** A fresh sitting for the same guest (a new anonymous identity, as a returning phone would have). */
  async function nextVisit(f: { restaurantId: string; tableId: string }) {
    const tableId = await createTable(db, f.restaurantId);
    const session = await createCustomerSession(db, f.restaurantId, tableId);
    const cartId = await createCart(db, f.restaurantId, session.sessionId);
    return { ...session, cartId };
  }

  async function serveOrder(ownerId: string, orderId: string) {
    for (const next of ["confirmed", "preparing", "ready", "served"]) {
      await transitionOrderStatus(db, ownerId, orderId, next);
    }
  }

  it("issues one unguessable code at capture, and the same code again while it lives", async () => {
    const f = await rewardFixture();
    await capture(f.userId);

    const first = await issue(f.userId);
    expect(first).toBeDefined();
    expect(first.code).toMatch(/^[A-HJKMNP-TV-Z2-9]{10}$/);
    expect(first.reward_label).toBe("Free Garlic Naan");
    expect(first.freshly_issued).toBe(true);
    expect(first.guest_email).toBe("mary@example.com");
    expect(first.email_consent).toBe(true);
    const days = (Date.parse(first.expires_at) - Date.now()) / 86_400_000;
    expect(days).toBeGreaterThan(13);
    expect(days).toBeLessThan(15);

    const again = await issue(f.userId);
    expect(again.code).toBe(first.code);
    expect(again.freshly_issued).toBe(false);

    const { rows } = await db.admin.query(
      "select count(*)::int as n from public.guest_reward_codes where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect((rows[0] as { n: number }).n).toBe(1);
  });

  it("issues different codes to different guests", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const mine = await issue(f.userId);

    const other = await nextVisit(f);
    await capture(other.userId, "+15557654321");
    const theirs = await issue(other.userId);

    expect(theirs.code).not.toBe(mine.code);
  });

  it("issues nothing without a capture, with rewards off, or with no reward chosen", async () => {
    const f = await rewardFixture();
    expect(await issue(f.userId)).toBeUndefined();

    await capture(f.userId);
    await db.admin.query(
      "update public.restaurant_settings set guest_rewards_enabled = false where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect(await issue(f.userId)).toBeUndefined();

    await db.admin.query(
      `update public.restaurant_settings
       set guest_rewards_enabled = true, welcome_reward_menu_item_id = null
       where restaurant_id = $1;`,
      [f.restaurantId],
    );
    expect(await issue(f.userId)).toBeUndefined();
  });

  it("issues nothing while the chosen dish is unavailable, and resumes when it is back", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    await db.admin.query(
      "update public.menu_items set is_available = false where id = $1;",
      [f.dishId],
    );
    expect(await issue(f.userId)).toBeUndefined();
    await db.admin.query(
      "update public.menu_items set is_available = true where id = $1;",
      [f.dishId],
    );
    expect(await issue(f.userId)).toBeDefined();
  });

  it("mints a fresh code once the old one has expired", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const first = await issue(f.userId);
    // Age the code as if it had been issued 15 days ago.
    await db.admin.query(
      `update public.guest_reward_codes
       set issued_at = now() - interval '15 days',
           expires_at = now() - interval '1 hour'
       where code = $1;`,
      [first.code],
    );

    const second = await issue(f.userId);
    expect(second.code).not.toBe(first.code);
    expect(second.freshly_issued).toBe(true);
    expect((await codeRow(f.restaurantId, first.code))?.status).toBe("expired");
    expect((await codeRow(f.restaurantId, second.code))?.status).toBe("issued");
  });

  it("prices the free dish off the order at submit, notes the code for the kitchen, and burns it", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const issued = await issue(f.userId);

    const visit = await nextVisit(f);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.mainId,
      {
        unitPrice: 20,
      },
    );
    await apply(visit.userId, issued.code);

    const order = await submitOrder(db, visit.userId, key());
    expect(Number(order.subtotal)).toBe(20);
    expect(Number(order.total)).toBe(20);

    const { rows: lines } = await db.admin.query(
      "select item_name, line_total, reward_code from public.order_items where order_id = $1 order by item_name;",
      [order.id],
    );
    expect(lines).toEqual([
      { item_name: "Butter Chicken", line_total: "20.00", reward_code: null },
      {
        item_name: "Garlic Naan",
        line_total: "0.00",
        reward_code: issued.code,
      },
    ]);

    const burned = await codeRow(f.restaurantId, issued.code);
    expect(burned?.status).toBe("redeemed");
    expect(burned?.redeemed_order_id).toBe(order.id);
  });

  it("takes the priciest eligible unit up to the cap in category mode", async () => {
    const f = await rewardFixture();
    const dearId = await createMenuItem(db, f.restaurantId, f.appsId, {
      name: "Samosa Plate",
      price: 14,
    });
    await db.admin.query(
      `update public.restaurant_settings
       set welcome_reward_kind = 'category_cap',
           welcome_reward_menu_item_id = null,
           welcome_reward_category_id = $2,
           welcome_reward_cap_amount = 10
       where restaurant_id = $1;`,
      [f.restaurantId, f.appsId],
    );
    await capture(f.userId);
    const issued = await issue(f.userId);
    expect(issued.reward_label).toBe("Up to $10.00 off a dish from Appetizers");

    const visit = await nextVisit(f);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    await addCartItem(db, visit.userId, visit.cartId, f.restaurantId, dearId, {
      unitPrice: 14,
    });
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.mainId,
      {
        unitPrice: 20,
      },
    );
    await apply(visit.userId, issued.code);

    const order = await submitOrder(db, visit.userId, key());
    // 12 + 14 + 20 − 10 (the cap, off the priciest appetizer).
    expect(Number(order.subtotal)).toBe(36);
    const { rows: lines } = await db.admin.query(
      "select line_total, reward_code from public.order_items where order_id = $1 and reward_code is not null;",
      [order.id],
    );
    expect(lines).toEqual([{ line_total: "4.00", reward_code: issued.code }]);
  });

  it("refuses to submit an attached code with nothing it covers in the cart — and the code survives", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const issued = await issue(f.userId);

    const visit = await nextVisit(f);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.mainId,
      {
        unitPrice: 20,
      },
    );
    await apply(visit.userId, issued.code);
    await expect(submitOrder(db, visit.userId, key())).rejects.toThrow(
      "REWARD_NO_ELIGIBLE_ITEM",
    );
    expect((await codeRow(f.restaurantId, issued.code))?.status).toBe("issued");

    // The guest adds the dish and the same code goes through.
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    const order = await submitOrder(db, visit.userId, key());
    expect(Number(order.subtotal)).toBe(20);
    expect((await codeRow(f.restaurantId, issued.code))?.status).toBe(
      "redeemed",
    );
  });

  it("an abandoned cart leaves the code valid for a later visit", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const issued = await issue(f.userId);

    const visit = await nextVisit(f);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    await apply(visit.userId, issued.code);
    // The guest walks away: no submit, ever, from this cart.

    const later = await nextVisit(f);
    // The returning guest is recognised when they capture again in the
    // new sitting (the PR 1 merge) — and the code is still theirs.
    await capture(later.userId);
    const state = await db.asUser(later.userId, async (c) => {
      const { rows } = await c.query<{ code: string | null }>(
        "select code from public.guest_reward_state();",
      );
      return rows[0];
    });
    expect(state?.code).toBe(issued.code);
    expect((await codeRow(f.restaurantId, issued.code))?.status).toBe("issued");

    await addCartItem(
      db,
      later.userId,
      later.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    await apply(later.userId, issued.code);
    const order = await submitOrder(db, later.userId, key());
    expect(Number(order.subtotal)).toBe(0);
    expect((await codeRow(f.restaurantId, issued.code))?.status).toBe(
      "redeemed",
    );
  });

  it("refuses a second redemption of a burned code", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const issued = await issue(f.userId);

    const visit = await nextVisit(f);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    await apply(visit.userId, issued.code);
    await submitOrder(db, visit.userId, key());

    const again = await nextVisit(f);
    await expect(apply(again.userId, issued.code)).rejects.toThrow(
      "REWARD_ALREADY_USED",
    );
  });

  it("refuses another restaurant's code, and the right code with the wrong phone", async () => {
    const a = await rewardFixture();
    await capture(a.userId);
    const issuedA = await issue(a.userId);

    // The same phone captured at a second restaurant is a different
    // guest there; restaurant A's code means nothing at B's tables.
    const b = await rewardFixture();
    await capture(b.userId);
    await expect(apply(b.userId, issuedA.code)).rejects.toThrow(
      "REWARD_NOT_FOUND",
    );

    // And at the right restaurant, the code without its phone is nothing.
    const visit = await nextVisit(a);
    await expect(
      apply(visit.userId, issuedA.code, "+15550000000"),
    ).rejects.toThrow("REWARD_NOT_FOUND");
    await expect(apply(visit.userId, "ZZZZZZZZZZ")).rejects.toThrow(
      "REWARD_NOT_FOUND",
    );
  });

  it("refuses an expired code, and the next issuance sweeps it to expired", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const issued = await issue(f.userId);
    await db.admin.query(
      `update public.guest_reward_codes
       set issued_at = now() - interval '15 days',
           expires_at = now() - interval '1 minute'
       where code = $1;`,
      [issued.code],
    );

    const visit = await nextVisit(f);
    await expect(apply(visit.userId, issued.code)).rejects.toThrow(
      "REWARD_EXPIRED",
    );

    // Expiry is enforced from expires_at at every read; the stored
    // status catches up when the guest is next issued a code.
    await capture(visit.userId);
    const fresh = await issue(visit.userId);
    expect(fresh.code).not.toBe(issued.code);
    expect((await codeRow(f.restaurantId, issued.code))?.status).toBe(
      "expired",
    );
  });

  it("throttles code guessing per sitting, like the other public surfaces", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    await issue(f.userId);
    const visit = await nextVisit(f);

    // The real flow (reward-actions.ts): each attempt is noted in its
    // own call first, because a refusal inside apply_reward_code()
    // would roll the note back with it.
    const note = (userId: string) =>
      db.asUser(userId, async (c) => {
        const { rows } = await c.query<{ n: number }>(
          "select public.note_reward_code_attempt() as n;",
        );
        return rows[0].n;
      });

    for (let i = 0; i < 10; i += 1) {
      await note(visit.userId);
      await expect(apply(visit.userId, "AAAAAAAAAA")).rejects.toThrow(
        "REWARD_NOT_FOUND",
      );
    }
    // The eleventh note puts the sitting over the cap, and
    // apply_reward_code() itself refuses from there.
    expect(await note(visit.userId)).toBe(11);
    await expect(apply(visit.userId, "AAAAAAAAAA")).rejects.toThrow(
      "REWARD_TOO_MANY_ATTEMPTS",
    );
  });

  it("credits points when the order is served, at the default rate, once", async () => {
    const f = await rewardFixture();
    await capture(f.userId);

    const cartId = await createCart(db, f.restaurantId, f.sessionId);
    await addCartItem(db, f.userId, cartId, f.restaurantId, f.mainId, {
      unitPrice: 20,
    });
    const order = await submitOrder(db, f.userId, key());
    expect(await guestPoints(f.restaurantId)).toBe(0);

    await serveOrder(f.ownerId, order.id);
    expect(await guestPoints(f.restaurantId)).toBe(20);

    const { rows: events } = await db.admin.query(
      "select points from public.guest_point_events where order_id = $1;",
      [order.id],
    );
    expect(events).toEqual([{ points: 20 }]);
  });

  it("credits the guest who redeemed a code even when that sitting never captured", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    const issued = await issue(f.userId);

    // The redemption sitting belongs to a fresh identity that never
    // filled the capture card — the code plus its phone is the link.
    const visit = await nextVisit(f);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.dishId,
      {
        unitPrice: 12,
      },
    );
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.mainId,
      {
        unitPrice: 20,
      },
    );
    await apply(visit.userId, issued.code);
    const order = await submitOrder(db, visit.userId, key());

    await serveOrder(f.ownerId, order.id);
    // Points on what was actually paid: $32 of food, $12 of it free.
    expect(await guestPoints(f.restaurantId)).toBe(20);
  });

  it("withholds points from a cancelled order", async () => {
    const f = await rewardFixture();
    await capture(f.userId);

    const cartId = await createCart(db, f.restaurantId, f.sessionId);
    await addCartItem(db, f.userId, cartId, f.restaurantId, f.mainId, {
      unitPrice: 20,
    });
    const order = await submitOrder(db, f.userId, key());
    await transitionOrderStatus(db, f.ownerId, order.id, "cancelled");

    expect(await guestPoints(f.restaurantId)).toBe(0);
    const { rows } = await db.admin.query(
      "select count(*)::int as n from public.guest_point_events where order_id = $1;",
      [order.id],
    );
    expect((rows[0] as { n: number }).n).toBe(0);
  });

  it("honours the owner's points rate, including off", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    await db.admin.query(
      "update public.restaurant_settings set loyalty_points_per_dollar = 2 where restaurant_id = $1;",
      [f.restaurantId],
    );
    const cartId = await createCart(db, f.restaurantId, f.sessionId);
    await addCartItem(db, f.userId, cartId, f.restaurantId, f.mainId, {
      unitPrice: 20,
    });
    const order = await submitOrder(db, f.userId, key());
    await serveOrder(f.ownerId, order.id);
    expect(await guestPoints(f.restaurantId)).toBe(40);

    await db.admin.query(
      "update public.restaurant_settings set loyalty_points_per_dollar = 0 where restaurant_id = $1;",
      [f.restaurantId],
    );
    const visit = await nextVisit(f);
    await capture(visit.userId);
    await addCartItem(
      db,
      visit.userId,
      visit.cartId,
      f.restaurantId,
      f.mainId,
      {
        unitPrice: 20,
      },
    );
    const second = await submitOrder(db, visit.userId, key());
    await serveOrder(f.ownerId, second.id);
    expect(await guestPoints(f.restaurantId)).toBe(40);
  });

  it("lets only the restaurant's owners and managers read codes and points history", async () => {
    const f = await rewardFixture();
    await capture(f.userId);
    await issue(f.userId);

    const staff = await db.createAuthUser();
    await addMember(db, f.restaurantId, staff, "staff");
    const otherRestaurant = await createRestaurant(db);
    const otherOwner = await db.createAuthUser();
    await addMember(db, otherRestaurant, otherOwner, "owner");

    const countAs = (userId: string, table: string) =>
      db.asUser(userId, async (c) => {
        const { rows } = await c.query(
          `select id from public.${table} where restaurant_id = $1;`,
          [f.restaurantId],
        );
        return rows.length;
      });

    expect(await countAs(f.ownerId, "guest_reward_codes")).toBe(1);
    expect(await countAs(staff, "guest_reward_codes")).toBe(0);
    expect(await countAs(otherOwner, "guest_reward_codes")).toBe(0);
    expect(await countAs(f.userId, "guest_reward_codes")).toBe(0);
    expect(await countAs(otherOwner, "guest_point_events")).toBe(0);
  });

  it("gives nobody a direct write path to the reward tables, and refuses anonymous callers", async () => {
    const f = await rewardFixture();
    await capture(f.userId);

    await expect(
      db.asUser(f.ownerId, (c) =>
        c.query(
          "insert into public.guest_reward_codes (restaurant_id, guest_id, code, reward_kind, reward_label, expires_at) values ($1, $2, 'HACKHACK42', 'dish', 'Free anything', now());",
          [f.restaurantId, f.sessionId],
        ),
      ),
    ).rejects.toThrow();

    await expect(
      db.asAnon((c) => c.query("select * from public.issue_welcome_reward();")),
    ).rejects.toThrow();
    await expect(
      db.asAnon((c) =>
        c.query("select * from public.apply_reward_code('AAAAAAAAAA', $1);", [
          PHONE,
        ]),
      ),
    ).rejects.toThrow();
  });
});
