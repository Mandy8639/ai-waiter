// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import {
  addMember,
  createCategory,
  createCustomerSession,
  createMenuItem,
  createRestaurant,
  createTable,
} from "./helpers";

/**
 * One-click unsubscribe (20261209090000), against the real migration:
 * a guest's token stops their email from that restaurant and nothing
 * else; it works without signing in; it's idempotent; unknown tokens are
 * throttled platform-wide; a diner can fetch only their own token; and
 * the review sweep stops emailing an unsubscribed guest.
 */
describe("guest email unsubscribe", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  async function capturedGuest(phone = "+15551112222") {
    const restaurantId = await createRestaurant(db, { name: "Nashta" });
    const ownerId = await db.createAuthUser();
    await addMember(db, restaurantId, ownerId, "owner");
    const tableId = await createTable(db, restaurantId);
    const diner = await createCustomerSession(db, restaurantId, tableId);
    await db.asUser(diner.userId, (c) =>
      c.query(
        "select public.capture_guest('Mary', $1, 'mary@example.com', null, false, true);",
        [phone],
      ),
    );
    const { rows } = await db.admin.query<{
      id: string;
      unsubscribe_token: string;
    }>(
      "select id, unsubscribe_token from public.guests where restaurant_id = $1;",
      [restaurantId],
    );
    return {
      restaurantId,
      ownerId,
      ...diner,
      guestId: rows[0].id,
      token: rows[0].unsubscribe_token,
    };
  }

  const guestRow = async (guestId: string) => {
    const { rows } = await db.admin.query<{
      email_consent_at: string | null;
      email_unsubscribed_at: string | null;
      email: string | null;
    }>(
      "select email_consent_at, email_unsubscribed_at, email from public.guests where id = $1;",
      [guestId],
    );
    return rows[0];
  };

  it("every guest gets their own token", async () => {
    const a = await capturedGuest();
    const b = await capturedGuest();
    expect(a.token).toMatch(/^[0-9a-f-]{36}$/);
    expect(a.token).not.toBe(b.token);
  });

  it("works signed out: previews, then clears consent and stamps the time — idempotently", async () => {
    const g = await capturedGuest();
    const preview = await db.asAnon(async (c) => {
      const { rows } = await c.query(
        "select * from public.guest_unsubscribe_preview($1);",
        [g.token],
      );
      return rows;
    });
    expect(preview).toEqual([
      { restaurant_name: "Nashta", already_unsubscribed: false },
    ]);
    // Previewing changes nothing.
    expect((await guestRow(g.guestId)).email_consent_at).not.toBeNull();

    const name = await db.asAnon(async (c) => {
      const { rows } = await c.query<{ n: string }>(
        "select public.unsubscribe_guest_email($1) as n;",
        [g.token],
      );
      return rows[0].n;
    });
    expect(name).toBe("Nashta");
    const after = await guestRow(g.guestId);
    expect(after.email_consent_at).toBeNull();
    expect(after.email_unsubscribed_at).not.toBeNull();
    // The guest and their address are kept; only the consent goes.
    expect(after.email).toBe("mary@example.com");

    await db.asAnon((c) =>
      c.query("select public.unsubscribe_guest_email($1);", [g.token]),
    );
    expect((await guestRow(g.guestId)).email_unsubscribed_at).toEqual(
      after.email_unsubscribed_at,
    );
    const again = await db.asAnon(async (c) => {
      const { rows } = await c.query(
        "select * from public.guest_unsubscribe_preview($1);",
        [g.token],
      );
      return rows;
    });
    expect(again).toEqual([
      { restaurant_name: "Nashta", already_unsubscribed: true },
    ]);
  });

  it("touches only that guest", async () => {
    const a = await capturedGuest();
    const b = await capturedGuest();
    await db.asAnon((c) =>
      c.query("select public.unsubscribe_guest_email($1);", [a.token]),
    );
    expect((await guestRow(b.guestId)).email_consent_at).not.toBeNull();
  });

  it("an unknown token gets nothing, and a flood of them is throttled", async () => {
    const g = await capturedGuest();
    const unknown = await db.asAnon(async (c) => {
      const { rows } = await c.query<{ n: string | null }>(
        "select public.unsubscribe_guest_email($1) as n;",
        [crypto.randomUUID()],
      );
      return rows[0].n;
    });
    expect(unknown).toBeNull();
    await db.admin.query(
      "insert into public.guest_unsubscribe_misses (created_at) select now() from generate_series(1, 300);",
    );
    // Throttled: even a real token is not looked at until the flood passes.
    const throttled = await db.asAnon(async (c) => {
      const { rows } = await c.query<{ n: string | null }>(
        "select public.unsubscribe_guest_email($1) as n;",
        [g.token],
      );
      return rows[0].n;
    });
    expect(throttled).toBeNull();
    expect((await guestRow(g.guestId)).email_consent_at).not.toBeNull();
    await db.admin.query("delete from public.guest_unsubscribe_misses;");
  });

  it("a diner can fetch only their own guest's token; nobody can read the miss ledger", async () => {
    const g = await capturedGuest();
    const own = await db.asUser(g.userId, async (c) => {
      const { rows } = await c.query<{ t: string | null }>(
        "select public.my_guest_unsubscribe_token() as t;",
      );
      return rows[0].t;
    });
    expect(own).toBe(g.token);
    const stranger = await db.createAuthUser();
    const none = await db.asUser(stranger, async (c) => {
      const { rows } = await c.query<{ t: string | null }>(
        "select public.my_guest_unsubscribe_token() as t;",
      );
      return rows[0].t;
    });
    expect(none).toBeNull();
    const ledger = await db.asUser(g.ownerId, async (c) => {
      const { rows } = await c.query(
        "select * from public.guest_unsubscribe_misses;",
      );
      return rows;
    });
    expect(ledger).toEqual([]);
    await expect(
      db.asAnon((c) => c.query("select public.my_guest_unsubscribe_token();")),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      db.asUser(g.ownerId, (c) =>
        c.query("select public.guest_unsubscribe_token_for_send($1);", [
          crypto.randomUUID(),
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
  });

  it("an unsubscribed guest is not handed to the review sweep's sender", async () => {
    const g = await capturedGuest();
    await db.admin.query(
      "update public.restaurants set google_review_url = 'https://g.page/r/x/review' where id = $1;",
      [g.restaurantId],
    );
    await db.asUser(g.ownerId, (c) =>
      c.query("select public.set_review_requests_enabled($1, true);", [
        g.restaurantId,
      ]),
    );
    await db.asAnon((c) =>
      c.query("select public.unsubscribe_guest_email($1);", [g.token]),
    );
    // A served order for the visit, two hours ago.
    const categoryId = await createCategory(db, g.restaurantId);
    const menuItemId = await createMenuItem(db, g.restaurantId, categoryId);
    const { rows: cart } = await db.admin.query<{ id: string }>(
      "insert into public.carts (customer_session_id, restaurant_id) values ($1, $2) returning id;",
      [g.sessionId, g.restaurantId],
    );
    await db.asUser(g.userId, (c) =>
      c.query(
        "insert into public.cart_items (cart_id, restaurant_id, menu_item_id, quantity, unit_price, modifiers_price, line_total) values ($1, $2, $3, 1, 9, 0, 9);",
        [cart[0].id, g.restaurantId, menuItemId],
      ),
    );
    const { rows: order } = await db.asUser(g.userId, (c) =>
      c.query<{ id: string }>("select id from public.submit_order($1, null);", [
        `unsub-${Date.now()}`,
      ]),
    );
    for (const next of ["confirmed", "preparing", "ready", "served"]) {
      await db.asUser(g.ownerId, (c) =>
        c.query("select public.transition_order_status($1, $2);", [
          order[0].id,
          next,
        ]),
      );
    }
    await db.admin.query(
      "update public.order_status_history set created_at = now() - interval '3 hours' where order_id = $1;",
      [order[0].id],
    );
    const claimed = await db.asServiceRole(async (c) => {
      const { rows } = await c.query<{
        action: string;
        reason: string;
        guest_email: string | null;
      }>(
        "select action, reason, guest_email from public.claim_review_requests(true, 50) where restaurant_id = $1;",
        [g.restaurantId],
      );
      return rows;
    });
    expect(claimed).toEqual([
      { action: "skipped", reason: "no_email_consent", guest_email: null },
    ]);
  });
});
