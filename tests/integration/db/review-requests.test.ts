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
 * Review requests & unhappy-guest recovery (Growth Suite A3,
 * 20261205090000), against the real migration: about two hours after a
 * visit's food is served, a guest who left their email AND ticked the
 * email box is asked for a Google review — exactly once per visit,
 * enforced by a unique index; a guest without consent is logged as
 * skipped and never handed to the sender; a 1–2 star visit raises an
 * owner alert and its ask is held (no review link goes anywhere) until
 * the owner sends an apology, dismisses the alert, or 48 hours pass;
 * every decision is logged with its reason; and none of it is visible
 * or actionable across restaurants.
 */

const REVIEW_URL = "https://g.page/r/nashta/review";
let keyCounter = 0;
const key = () => `review-test-${Date.now()}-${++keyCounter}`;

interface ClaimRow {
  action: "send_review" | "owner_alert" | "skipped";
  send_id: string;
  alert_id: string | null;
  restaurant_id: string;
  guest_name: string;
  guest_email: string | null;
  order_id: string;
  rating: number | null;
  feedback_comment: string | null;
  review_url: string | null;
  reason: string;
  email_consent: boolean;
}

interface SendRow {
  automation: string;
  status: string;
  reason: string;
  channel: string | null;
  review_link_included: boolean;
  order_id: string;
  session_id: string;
}

describe("review requests & recovery", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  const claim = (emailConfigured = true) =>
    db.asServiceRole(async (c) => {
      const { rows } = await c.query<ClaimRow>(
        "select * from public.claim_review_requests($1, 50);",
        [emailConfigured],
      );
      return rows;
    });

  const record = (sendId: string, ok = true) =>
    db.asServiceRole((c) =>
      c.query("select public.record_automation_send($1, $2, $3, $4);", [
        sendId,
        ok,
        ok ? "re_123" : null,
        ok ? null : "resend 500: down",
      ]),
    );

  const sendsFor = async (restaurantId: string) => {
    const { rows } = await db.admin.query<SendRow>(
      `select automation, status, reason, channel, review_link_included, order_id, session_id
       from public.automation_sends where restaurant_id = $1 order by created_at;`,
      [restaurantId],
    );
    return rows;
  };

  const alertsFor = async (restaurantId: string) => {
    const { rows } = await db.admin.query<{
      id: string;
      status: string;
      rating: number;
      apology_draft: string | null;
    }>(
      "select id, status, rating, apology_draft from public.guest_recovery_alerts where restaurant_id = $1;",
      [restaurantId],
    );
    return rows;
  };

  /** A restaurant with a review link, the automation on, an owner and a dish. */
  async function restaurantFixture(options: { enable?: boolean } = {}) {
    const restaurantId = await createRestaurant(db, { name: "Nashta" });
    const ownerId = await db.createAuthUser();
    await addMember(db, restaurantId, ownerId, "owner");
    const categoryId = await createCategory(db, restaurantId);
    const menuItemId = await createMenuItem(db, restaurantId, categoryId);
    await db.admin.query(
      "update public.restaurants set google_review_url = $2 where id = $1;",
      [restaurantId, REVIEW_URL],
    );
    if (options.enable !== false) {
      await db.asUser(ownerId, (c) =>
        c.query("select public.set_review_requests_enabled($1, true);", [
          restaurantId,
        ]),
      );
    }
    return { restaurantId, ownerId, menuItemId };
  }

  /**
   * One visit: a seated diner who (optionally) leaves their details,
   * orders, is served `servedHoursAgo` ago, and (optionally) rates it.
   */
  async function visit(
    f: { restaurantId: string; ownerId: string; menuItemId: string },
    options: {
      phone?: string;
      email?: string | null;
      emailConsent?: boolean;
      capture?: boolean;
      rating?: number;
      comment?: string;
      servedHoursAgo?: number;
      orders?: number;
    } = {},
  ) {
    const tableId = await createTable(db, f.restaurantId);
    const { userId, sessionId } = await createCustomerSession(
      db,
      f.restaurantId,
      tableId,
    );
    if (options.capture !== false) {
      await db.asUser(userId, (c) =>
        c.query("select public.capture_guest($1, $2, $3, $4, $5, $6);", [
          "Mary Garcia",
          options.phone ?? "+15551230000",
          options.email === undefined ? "mary@example.com" : options.email,
          null,
          false,
          options.emailConsent ?? true,
        ]),
      );
    }
    const orderIds: string[] = [];
    // One cart per sitting; submit_order() empties it for the next order.
    const cartId = await createCart(db, f.restaurantId, sessionId);
    for (let i = 0; i < (options.orders ?? 1); i += 1) {
      await addCartItem(db, userId, cartId, f.restaurantId, f.menuItemId);
      const order = await submitOrder(db, userId, key());
      for (const next of ["confirmed", "preparing", "ready", "served"]) {
        await transitionOrderStatus(db, f.ownerId, order.id, next);
      }
      await db.admin.query(
        `update public.order_status_history
         set created_at = now() - make_interval(mins => $2)
         where order_id = $1 and status = 'served';`,
        [order.id, Math.round((options.servedHoursAgo ?? 3) * 60)],
      );
      orderIds.push(order.id);
    }
    if (options.rating !== undefined) {
      await db.asUser(userId, (c) =>
        c.query("select public.submit_order_feedback($1, $2, $3, $4);", [
          orderIds[0],
          options.rating,
          options.comment ?? null,
          "{}",
        ]),
      );
    }
    return { userId, sessionId, tableId, orderIds };
  }

  describe("the switch and the link", () => {
    it("is off by default, and can't be turned on without a review link", async () => {
      const f = await restaurantFixture({ enable: false });
      await db.admin.query(
        "update public.restaurants set google_review_url = null where id = $1;",
        [f.restaurantId],
      );
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query("select public.set_review_requests_enabled($1, true);", [
            f.restaurantId,
          ]),
        ),
      ).rejects.toThrow("REVIEW_LINK_MISSING");
      const { rows } = await db.admin.query<{
        review_requests_enabled: boolean;
      }>(
        "select review_requests_enabled from public.restaurant_settings where restaurant_id = $1;",
        [f.restaurantId],
      );
      expect(rows[0].review_requests_enabled).toBe(false);
    });

    it("clearing the link switches the automation off, and nothing is sent without one", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 5 });
      await db.asUser(f.ownerId, (c) =>
        c.query(
          "update public.restaurants set google_review_url = null where id = $1;",
          [f.restaurantId],
        ),
      );
      const { rows } = await db.admin.query<{
        review_requests_enabled: boolean;
      }>(
        "select review_requests_enabled from public.restaurant_settings where restaurant_id = $1;",
        [f.restaurantId],
      );
      expect(rows[0].review_requests_enabled).toBe(false);

      const claimed = await claim();
      expect(claimed.filter((r) => r.restaurant_id === f.restaurantId)).toEqual(
        [],
      );
      expect(await sendsFor(f.restaurantId)).toEqual([]);
    });

    it("only an owner or manager of that restaurant can flip it", async () => {
      const f = await restaurantFixture({ enable: false });
      const staff = await db.createAuthUser();
      await addMember(db, f.restaurantId, staff, "staff");
      await expect(
        db.asUser(staff, (c) =>
          c.query("select public.set_review_requests_enabled($1, true);", [
            f.restaurantId,
          ]),
        ),
      ).rejects.toThrow("REVIEW_REQUESTS_FORBIDDEN");

      const other = await restaurantFixture();
      await expect(
        db.asUser(other.ownerId, (c) =>
          c.query("select public.set_review_requests_enabled($1, true);", [
            f.restaurantId,
          ]),
        ),
      ).rejects.toThrow("REVIEW_REQUESTS_FORBIDDEN");
    });
  });

  describe("consent and contactability", () => {
    it("never hands the sender a guest who didn't tick the email box — logged as skipped", async () => {
      const f = await restaurantFixture();
      await visit(f, { emailConsent: false, rating: 5 });

      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        action: "skipped",
        reason: "no_email_consent",
        guest_email: null,
        review_url: null,
        email_consent: false,
      });

      const sends = await sendsFor(f.restaurantId);
      expect(sends).toEqual([
        expect.objectContaining({
          automation: "review_request",
          status: "skipped",
          reason: "no_email_consent",
          channel: null,
          review_link_included: false,
        }),
      ]);
      // Logged once: the next sweep doesn't reconsider it.
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
    });

    it("a 1–2 star guest without consent gets no alert and no message either", async () => {
      const f = await restaurantFixture();
      await visit(f, { emailConsent: false, rating: 1 });
      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine.map((r) => [r.action, r.reason])).toEqual([
        ["skipped", "no_email_consent"],
      ]);
      expect(await alertsFor(f.restaurantId)).toEqual([]);
    });

    it("skips a guest with no email on file", async () => {
      const f = await restaurantFixture();
      await visit(f, { email: null, emailConsent: false });
      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine.map((r) => [r.action, r.reason])).toEqual([
        ["skipped", "no_email"],
      ]);
    });

    it("ignores diners who never left their details", async () => {
      const f = await restaurantFixture();
      await visit(f, { capture: false, rating: 5 });
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      expect(await sendsFor(f.restaurantId)).toEqual([]);
    });

    it("degrades to a logged skip when the server has no email configured", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 5 });
      const mine = (await claim(false)).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine.map((r) => [r.action, r.reason, r.guest_email])).toEqual([
        ["skipped", "email_not_configured", null],
      ]);
    });
  });

  describe("timing and once per visit", () => {
    it("waits about two hours after the food is served", async () => {
      const f = await restaurantFixture();
      await visit(f, { servedHoursAgo: 1 });
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);

      await db.admin.query(
        `update public.order_status_history h set created_at = now() - interval '2 hours 5 minutes'
         from public.orders o where o.id = h.order_id and o.restaurant_id = $1 and h.status = 'served';`,
        [f.restaurantId],
      );
      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine.map((r) => [r.action, r.reason])).toEqual([
        ["send_review", "no_feedback"],
      ]);
    });

    it("sends a 4–5 star guest the review link, once — never twice for the same visit", async () => {
      const f = await restaurantFixture();
      const v = await visit(f, { rating: 5, orders: 2 });

      const first = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      // Two served orders in one sitting are one visit: one message.
      expect(first).toHaveLength(1);
      expect(first[0]).toMatchObject({
        action: "send_review",
        reason: "rating_4_5",
        guest_email: "mary@example.com",
        review_url: REVIEW_URL,
        email_consent: true,
      });
      await record(first[0].send_id);

      // A second sweep, and a direct second insert, both find it taken.
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      const { rows: guest } = await db.admin.query<{ id: string }>(
        "select id from public.guests where restaurant_id = $1;",
        [f.restaurantId],
      );
      await expect(
        db.admin.query(
          `insert into public.automation_sends
             (restaurant_id, automation, guest_id, order_id, session_id, status, reason)
           values ($1, 'review_request', $2, $3, $4, 'pending', 'no_feedback');`,
          [f.restaurantId, guest[0].id, v.orderIds[1], v.sessionId],
        ),
      ).rejects.toThrow(/automation_sends_once_per_visit/);

      const sends = await sendsFor(f.restaurantId);
      expect(sends).toEqual([
        expect.objectContaining({
          status: "sent",
          reason: "rating_4_5",
          channel: "email",
          review_link_included: true,
        }),
      ]);
    });

    it("a new visit by the same guest is a new message", async () => {
      const f = await restaurantFixture();
      await visit(f, { phone: "+15557770000" });
      await visit(f, { phone: "+15557770000" });
      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine).toHaveLength(2);
      expect(new Set(mine.map((r) => r.guest_name)).size).toBe(1);
    });

    it("a 3-star guest is asked like everyone else — the rating never gates the ask", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 3 });
      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine.map((r) => [r.action, r.reason])).toEqual([
        ["send_review", "rating_3"],
      ]);
    });

    it("records a failed send with its error, and never retries it on its own", async () => {
      const f = await restaurantFixture();
      await visit(f);
      const [row] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      await record(row.send_id, false);
      const { rows } = await db.admin.query<{
        status: string;
        error: string;
        review_link_included: boolean;
      }>(
        "select status, error, review_link_included from public.automation_sends where id = $1;",
        [row.send_id],
      );
      expect(rows[0]).toEqual({
        status: "failed",
        error: "resend 500: down",
        review_link_included: false,
      });
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
    });
  });

  describe("the 1–2 star path", () => {
    it("raises an owner alert and holds the review email — not sent before the owner acts", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 2, comment: "Cold dosa, long wait." });

      const mine = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine).toHaveLength(1);
      expect(mine[0]).toMatchObject({
        action: "owner_alert",
        reason: "held_pending_owner",
        rating: 2,
        feedback_comment: "Cold dosa, long wait.",
        // Nothing to send to the guest is handed back at all.
        guest_email: null,
        review_url: null,
      });
      expect(mine[0].alert_id).toBeTruthy();

      const alerts = await alertsFor(f.restaurantId);
      expect(alerts).toEqual([
        expect.objectContaining({ status: "open", rating: 2 }),
      ]);
      const sends = await sendsFor(f.restaurantId);
      expect(sends).toEqual([
        expect.objectContaining({
          automation: "review_request",
          status: "held",
          reason: "held_pending_owner",
          review_link_included: false,
        }),
      ]);

      // Sweeps while the alert is open hand back nothing for this guest.
      for (let i = 0; i < 2; i += 1) {
        expect(
          (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
        ).toEqual([]);
      }
      const { rows } = await db.admin.query<{ n: number }>(
        `select count(*)::int as n from public.automation_sends
         where restaurant_id = $1 and (status = 'sent' or review_link_included);`,
        [f.restaurantId],
      );
      expect(rows[0].n).toBe(0);
    });

    it("the lowest rating in a sitting decides, and the alert points at that order", async () => {
      const f = await restaurantFixture();
      const v = await visit(f, { orders: 2 });
      await db.asUser(v.userId, (c) =>
        c.query("select public.submit_order_feedback($1, 5, null, '{}');", [
          v.orderIds[0],
        ]),
      );
      await db.asUser(v.userId, (c) =>
        c.query(
          "select public.submit_order_feedback($1, 1, 'Wrong dish', '{}');",
          [v.orderIds[1]],
        ),
      );
      const [row] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(row).toMatchObject({
        action: "owner_alert",
        rating: 1,
        order_id: v.orderIds[1],
        feedback_comment: "Wrong dish",
      });
    });

    it("alerts the owner even when email isn't configured", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 1 });
      const mine = (await claim(false)).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(mine.map((r) => r.action)).toEqual(["owner_alert"]);
    });

    it("after the owner releases it, the held email sends — asked like everyone, once", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 1 });
      const [alertRow] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      await db.asUser(f.ownerId, (c) =>
        c.query("select public.dismiss_recovery_alert($1);", [
          alertRow.alert_id,
        ]),
      );

      const released = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(released).toHaveLength(1);
      expect(released[0]).toMatchObject({
        action: "send_review",
        reason: "released_by_owner",
        send_id: alertRow.send_id,
        review_url: REVIEW_URL,
        guest_email: "mary@example.com",
      });
      await record(released[0].send_id);
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      expect(await alertsFor(f.restaurantId)).toEqual([
        expect.objectContaining({ status: "dismissed" }),
      ]);
    });

    it("a held email nobody acted on goes out after 48 hours, so a rating never withholds it for good", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 2 });
      const [alertRow] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      await db.admin.query(
        "update public.automation_sends set hold_until = now() - interval '1 minute' where id = $1;",
        [alertRow.send_id],
      );
      const released = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(released.map((r) => [r.action, r.reason])).toEqual([
        ["send_review", "hold_expired"],
      ]);
      // The alert itself stays open for the owner.
      expect(await alertsFor(f.restaurantId)).toEqual([
        expect.objectContaining({ status: "open" }),
      ]);
    });

    it("the owner's apology is the one message: the held ask rides along, and neither repeats", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 1, comment: "Never again." });
      const [alertRow] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );

      const { rows: claimed } = await db.asUser(f.ownerId, (c) =>
        c.query<{
          send_id: string;
          guest_email: string;
          review_url: string | null;
        }>("select * from public.claim_recovery_apology($1, $2);", [
          alertRow.alert_id,
          "We're so sorry.",
        ]),
      );
      expect(claimed[0]).toMatchObject({
        guest_email: "mary@example.com",
        review_url: REVIEW_URL,
      });
      // A double-click is refused while the first is in flight.
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query("select * from public.claim_recovery_apology($1, $2);", [
            alertRow.alert_id,
            "Again",
          ]),
        ),
      ).rejects.toThrow("RECOVERY_ALREADY_SENT");

      await db.asUser(f.ownerId, (c) =>
        c.query(
          "select public.finish_recovery_apology($1, true, true, 're_1', null);",
          [claimed[0].send_id],
        ),
      );

      const sends = await sendsFor(f.restaurantId);
      expect(sends.map((s) => [s.automation, s.status, s.reason])).toEqual([
        ["review_request", "sent", "included_in_apology"],
        ["recovery_apology", "sent", "owner_sent"],
      ]);
      expect(await alertsFor(f.restaurantId)).toEqual([
        expect.objectContaining({ status: "apology_sent" }),
      ]);
      // Nothing more for this visit, ever.
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query("select * from public.claim_recovery_apology($1, $2);", [
            alertRow.alert_id,
            "Again",
          ]),
        ),
      ).rejects.toThrow("RECOVERY_ALERT_CLOSED");
    });

    it("a failed apology can be retried; the ask stays held until one goes", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 1 });
      const [alertRow] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      const attempt = async () => {
        const { rows } = await db.asUser(f.ownerId, (c) =>
          c.query<{ send_id: string }>(
            "select * from public.claim_recovery_apology($1, 'Sorry.');",
            [alertRow.alert_id],
          ),
        );
        return rows[0].send_id;
      };
      const firstId = await attempt();
      await db.asUser(f.ownerId, (c) =>
        c.query(
          "select public.finish_recovery_apology($1, false, true, null, 'resend 500');",
          [firstId],
        ),
      );
      expect(
        (await sendsFor(f.restaurantId)).map((s) => [s.automation, s.status]),
      ).toEqual([
        ["review_request", "held"],
        ["recovery_apology", "failed"],
      ]);
      expect(await attempt()).toBe(firstId);
    });

    it("refuses an apology to a guest who withdrew their address", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 1 });
      const [alertRow] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      await db.admin.query(
        "update public.guests set email_consent_at = null where restaurant_id = $1;",
        [f.restaurantId],
      );
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query("select * from public.claim_recovery_apology($1, 'Sorry');", [
            alertRow.alert_id,
          ]),
        ),
      ).rejects.toThrow("RECOVERY_NO_CONSENT");

      // And a released ask for them is logged as skipped, not sent.
      await db.asUser(f.ownerId, (c) =>
        c.query("select public.dismiss_recovery_alert($1);", [
          alertRow.alert_id,
        ]),
      );
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      expect(
        (await sendsFor(f.restaurantId)).map((s) => [s.status, s.reason]),
      ).toEqual([["skipped", "no_email_consent"]]);
    });

    it("drafts: the sweep fills an empty one; an owner's AI redrafts are capped", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 2 });
      const [alertRow] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      await db.asServiceRole((c) =>
        c.query("select public.set_recovery_alert_draft($1, $2, 'template');", [
          alertRow.alert_id,
          "First draft.",
        ]),
      );
      // A late sweep never overwrites what's there.
      await db.asServiceRole((c) =>
        c.query("select public.set_recovery_alert_draft($1, $2, 'ai');", [
          alertRow.alert_id,
          "Late draft.",
        ]),
      );
      expect((await alertsFor(f.restaurantId))[0].apology_draft).toBe(
        "First draft.",
      );

      for (let i = 0; i < 5; i += 1) {
        await db.asUser(f.ownerId, (c) =>
          c.query("select public.save_recovery_alert_draft($1, $2, 'ai');", [
            alertRow.alert_id,
            `AI draft ${i}`,
          ]),
        );
      }
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query("select public.save_recovery_alert_draft($1, $2, 'ai');", [
            alertRow.alert_id,
            "One more",
          ]),
        ),
      ).rejects.toThrow("RECOVERY_DRAFT_LIMIT");
    });
  });

  describe("late feedback (20261211090000)", () => {
    const rate = (userId: string, orderId: string, rating: number) =>
      db.asUser(userId, (c) =>
        c.query(
          "select public.submit_order_feedback($1, $2, 'Too salty', '{}');",
          [orderId, rating],
        ),
      );

    it("a 1–2 star rating after the review ask was sent raises one alert, and never a second ask", async () => {
      const f = await restaurantFixture();
      const v = await visit(f);
      const [ask] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(ask.action).toBe("send_review");
      await record(ask.send_id);

      await rate(v.userId, v.orderIds[0], 1);
      const late = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(late).toHaveLength(1);
      expect(late[0]).toMatchObject({
        action: "owner_alert",
        reason: "late_feedback",
        rating: 1,
        feedback_comment: "Too salty",
        guest_email: null,
        review_url: null,
      });
      expect(await alertsFor(f.restaurantId)).toEqual([
        expect.objectContaining({ status: "open", rating: 1 }),
      ]);
      // Once per visit.
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);

      // The apology carries no review link: the ask already went.
      const { rows } = await db.asUser(f.ownerId, (c) =>
        c.query<{ send_id: string; review_url: string | null }>(
          "select * from public.claim_recovery_apology($1, 'Sorry');",
          [late[0].alert_id],
        ),
      );
      expect(rows[0].review_url).toBeNull();
      await db.asUser(f.ownerId, (c) =>
        c.query(
          "select public.finish_recovery_apology($1, true, false, 're_9', null);",
          [rows[0].send_id],
        ),
      );
      const sends = await sendsFor(f.restaurantId);
      expect(sends.map((s) => [s.automation, s.status, s.reason])).toEqual([
        ["review_request", "sent", "no_feedback"],
        ["recovery_apology", "sent", "owner_sent"],
      ]);
    });

    it("no alert for a 3+ rating, a guest without consent, or with the automation off", async () => {
      const f = await restaurantFixture();
      const happy = await visit(f, { phone: "+15550000001" });
      const noConsent = await visit(f, {
        phone: "+15550000002",
        emailConsent: false,
      });
      for (const row of (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      )) {
        if (row.action === "send_review") await record(row.send_id);
      }
      await rate(happy.userId, happy.orderIds[0], 3);
      await rate(noConsent.userId, noConsent.orderIds[0], 1);
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);

      const g = await restaurantFixture();
      const v = await visit(g);
      const [ask] = (await claim()).filter(
        (r) => r.restaurant_id === g.restaurantId,
      );
      await record(ask.send_id);
      await db.asUser(g.ownerId, (c) =>
        c.query("select public.set_review_requests_enabled($1, false);", [
          g.restaurantId,
        ]),
      );
      await rate(v.userId, v.orderIds[0], 2);
      expect(
        (await claim()).filter((r) => r.restaurant_id === g.restaurantId),
      ).toEqual([]);
      expect(await alertsFor(g.restaurantId)).toEqual([]);
    });
  });

  describe("tenancy and access", () => {
    it("another restaurant's owner, and this restaurant's staff, see and touch nothing", async () => {
      const a = await restaurantFixture();
      await visit(a, { rating: 1 });
      await visit(a, { rating: 5, phone: "+15550001111" });
      const mine = (await claim()).filter(
        (r) => r.restaurant_id === a.restaurantId,
      );
      const alertId = mine.find((r) => r.action === "owner_alert")!.alert_id;

      const b = await restaurantFixture();
      const staff = await db.createAuthUser();
      await addMember(db, a.restaurantId, staff, "staff");

      for (const outsider of [b.ownerId, staff]) {
        const sends = await db.asUser(outsider, (c) =>
          c.query(
            "select id from public.automation_sends where restaurant_id = $1;",
            [a.restaurantId],
          ),
        );
        expect(sends.rows).toEqual([]);
        const alerts = await db.asUser(outsider, (c) =>
          c.query(
            "select id from public.guest_recovery_alerts where restaurant_id = $1;",
            [a.restaurantId],
          ),
        );
        expect(alerts.rows).toEqual([]);
        await expect(
          db.asUser(outsider, (c) =>
            c.query("select public.dismiss_recovery_alert($1);", [alertId]),
          ),
        ).rejects.toThrow("RECOVERY_ALERT_NOT_FOUND");
        await expect(
          db.asUser(outsider, (c) =>
            c.query("select * from public.claim_recovery_apology($1, 'x');", [
              alertId,
            ]),
          ),
        ).rejects.toThrow("RECOVERY_ALERT_NOT_FOUND");
        await expect(
          db.asUser(outsider, (c) =>
            c.query(
              "select public.save_recovery_alert_draft($1, 'x', 'template');",
              [alertId],
            ),
          ),
        ).rejects.toThrow("RECOVERY_ALERT_NOT_FOUND");
      }

      // The owner sees their own log and alert.
      const own = await db.asUser(a.ownerId, (c) =>
        c.query(
          "select status from public.automation_sends where restaurant_id = $1 order by status;",
          [a.restaurantId],
        ),
      );
      expect(own.rows).toEqual([{ status: "held" }, { status: "pending" }]);
    });

    it("no client writes the log or the alerts directly", async () => {
      const f = await restaurantFixture();
      await visit(f, { rating: 1 });
      const [row] = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query(
            "update public.automation_sends set status = 'sent' where id = $1 returning id;",
            [row.send_id],
          ),
        ),
      ).resolves.toMatchObject({ rows: [] });
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query(
            "update public.guest_recovery_alerts set status = 'dismissed' where id = $1 returning id;",
            [row.alert_id],
          ),
        ),
      ).resolves.toMatchObject({ rows: [] });
      await expect(
        db.asUser(f.ownerId, (c) =>
          c.query(
            `insert into public.automation_sends
               (restaurant_id, automation, guest_id, order_id, session_id, status, reason)
             select restaurant_id, 'recovery_apology', guest_id, order_id, session_id, 'sent', 'owner_sent'
             from public.guest_recovery_alerts where id = $1;`,
            [row.alert_id],
          ),
        ),
      ).rejects.toThrow(/row-level security/);
    });

    it("the sweep's functions are the service role's alone", async () => {
      const f = await restaurantFixture();
      for (const sql of [
        "select * from public.claim_review_requests(true, 50);",
        "select public.review_requests_due();",
        "select * from public.review_request_candidates();",
        `select public.record_automation_send('${crypto.randomUUID()}', true, null, null);`,
        `select public.set_recovery_alert_draft('${crypto.randomUUID()}', 'x', 'ai');`,
      ]) {
        await expect(db.asUser(f.ownerId, (c) => c.query(sql))).rejects.toThrow(
          /permission denied/i,
        );
        await expect(db.asAnon((c) => c.query(sql))).rejects.toThrow(
          /permission denied/i,
        );
      }
    });

    it("review_requests_due() says yes only while something is due", async () => {
      const due = async () =>
        db.asServiceRole(async (c) => {
          const { rows } = await c.query<{ due: boolean }>(
            "select public.review_requests_due() as due;",
          );
          return rows[0].due;
        });
      await claim(); // drain whatever earlier tests left
      expect(await due()).toBe(false);
      const f = await restaurantFixture();
      await visit(f);
      expect(await due()).toBe(true);
      await claim();
      expect(await due()).toBe(false);
    });
  });

  describe("the owner's alert email opt-out", () => {
    it("each owner controls their own, and the recipient list honours it", async () => {
      const f = await restaurantFixture();
      const coOwner = await db.createAuthUser("co-owner@example.com");
      await addMember(db, f.restaurantId, coOwner, "owner");
      const recipients = () =>
        db.asServiceRole(async (c) => {
          const { rows } = await c.query<{ user_id: string }>(
            "select user_id from public.get_owner_email_recipients($1, 'guest_alert');",
            [f.restaurantId],
          );
          return rows.map((r) => r.user_id).sort();
        });
      expect(await recipients()).toEqual([f.ownerId, coOwner].sort());

      await db.asUser(coOwner, (c) =>
        c.query("select public.set_my_guest_alert_email($1, false);", [
          f.restaurantId,
        ]),
      );
      expect(await recipients()).toEqual([f.ownerId]);

      const stranger = await db.createAuthUser();
      await expect(
        db.asUser(stranger, (c) =>
          c.query("select public.set_my_guest_alert_email($1, false);", [
            f.restaurantId,
          ]),
        ),
      ).rejects.toThrow("EMAIL_PREFS_NOT_A_MEMBER");
    });

    it("the alert email rides the phase F once-only log", async () => {
      const f = await restaurantFixture();
      await db.asServiceRole((c) =>
        c.query(
          `insert into public.email_dispatches (restaurant_id, kind, dedupe_key, recipient_user_id)
           values ($1, 'guest_recovery_alert', 'alert-1', $2);`,
          [f.restaurantId, f.ownerId],
        ),
      );
      await expect(
        db.asServiceRole((c) =>
          c.query(
            `insert into public.email_dispatches (restaurant_id, kind, dedupe_key, recipient_user_id)
             values ($1, 'guest_recovery_alert', 'alert-1', $2);`,
            [f.restaurantId, f.ownerId],
          ),
        ),
      ).rejects.toThrow(/email_dispatches_once/);
    });
  });
});
