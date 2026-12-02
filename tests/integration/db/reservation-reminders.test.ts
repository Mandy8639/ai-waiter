// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";
import { addMember, createRestaurant, createTable } from "./helpers";

/**
 * Reservation reminders, the opt-in no-show follow-up and rescheduling
 * (20261210090000), against the real migration.
 */
describe("reservation reminders, follow-ups and rescheduling", () => {
  let db: TestDb;

  beforeAll(async () => {
    db = await createTestDb();
  });

  afterAll(async () => {
    await db.close();
  });

  async function fixture(role: "owner" | "staff" | "kitchen" = "owner") {
    const restaurantId = await createRestaurant(db, { name: "Nashta" });
    const userId = await db.createAuthUser();
    await addMember(db, restaurantId, userId, role);
    const tableId = await createTable(db, restaurantId);
    const otherTableId = await createTable(db, restaurantId);
    return { restaurantId, userId, tableId, otherTableId };
  }

  const hoursFromNow = (h: number) =>
    new Date(Date.now() + h * 3_600_000).toISOString();

  async function book(
    f: { restaurantId: string; userId: string; tableId: string },
    hours: number,
    email: string | null = "priya@example.com",
    tableId = f.tableId,
  ): Promise<string> {
    const { rows } = await db.asUser(f.userId, (c) =>
      c.query<{ id: string }>(
        "select id from public.create_reservation($1, $2, 'Priya Shah', '555-0100', $3, 2, $4, null);",
        [f.restaurantId, tableId, email, hoursFromNow(hours)],
      ),
    );
    return rows[0].id;
  }

  const reschedule = (
    userId: string,
    id: string,
    tableId: string | null,
    hours: number,
  ) =>
    db.asUser(userId, (c) =>
      c.query("select * from public.reschedule_reservation($1, $2, $3);", [
        id,
        tableId,
        hoursFromNow(hours),
      ]),
    );

  const claim = (emailConfigured = true) =>
    db.asServiceRole(async (c) => {
      const { rows } = await c.query<{
        message_id: string;
        kind: string;
        restaurant_id: string;
        customer_email: string;
      }>("select * from public.claim_reservation_messages($1, 50);", [
        emailConfigured,
      ]);
      return rows;
    });

  const messages = async (restaurantId: string) => {
    const { rows } = await db.admin.query<{
      kind: string;
      status: string;
      reason: string;
    }>(
      "select kind, status, reason from public.reservation_messages where restaurant_id = $1 order by created_at;",
      [restaurantId],
    );
    return rows;
  };

  describe("rescheduling", () => {
    it("moves a booking's time and table through the same double-booking check", async () => {
      const f = await fixture();
      const a = await book(f, 48);
      await book(f, 72, null, f.otherTableId);

      // Into a free slot: fine, on another table too.
      const { rows } = await reschedule(f.userId, a, f.otherTableId, 52);
      expect(rows[0]).toMatchObject({ table_id: f.otherTableId });

      // Into another booking's 90 minutes: refused.
      await expect(
        reschedule(f.userId, a, f.otherTableId, 72.5),
      ).rejects.toThrow("RESERVATION_TABLE_CONFLICT");
      // Moving within its own window doesn't conflict with itself.
      await reschedule(f.userId, a, f.otherTableId, 53);
    });

    it("moves a pending request's time only, and refuses finished bookings and past times", async () => {
      const f = await fixture();
      const { rows } = await db.admin.query<{ id: string }>(
        `insert into public.reservations (restaurant_id, customer_name, customer_phone, party_size, reservation_time, status)
         values ($1, 'Ana', '555', 2, $2, 'pending') returning id;`,
        [f.restaurantId, hoursFromNow(30)],
      );
      const moved = await reschedule(f.userId, rows[0].id, f.tableId, 40);
      expect(moved.rows[0]).toMatchObject({
        table_id: null,
        status: "pending",
      });

      const done = await book(f, 5);
      await db.asUser(f.userId, (c) =>
        c.query(
          "select public.transition_reservation_status($1, 'cancelled');",
          [done],
        ),
      );
      await expect(reschedule(f.userId, done, null, 6)).rejects.toThrow(
        "RESERVATION_NOT_RESCHEDULABLE",
      );
      const live = await book(f, 8);
      await expect(reschedule(f.userId, live, null, -3)).rejects.toThrow(
        "RESERVATION_INVALID_TIME",
      );
    });

    it("is front of house only, at that restaurant — and direct edits are still refused", async () => {
      const f = await fixture();
      const id = await book(f, 30);
      const kitchen = await db.createAuthUser();
      await addMember(db, f.restaurantId, kitchen, "kitchen");
      await expect(reschedule(kitchen, id, null, 31)).rejects.toThrow(
        "RESERVATION_FORBIDDEN",
      );
      const other = await fixture();
      await expect(reschedule(other.userId, id, null, 31)).rejects.toThrow(
        "RESERVATION_FORBIDDEN",
      );
      await expect(
        db.admin.query(
          "update public.reservations set reservation_time = now() + interval '40 hours' where id = $1;",
          [id],
        ),
      ).rejects.toThrow(/immutable after creation/);
    });
  });

  describe("reminders", () => {
    it("one reminder, 26 to 2 hours before, only with an email — and a fresh one after a reschedule", async () => {
      await claim(); // drain
      const f = await fixture();
      const soon = await book(f, 20);
      await book(f, 40, "later@example.com", f.otherTableId); // too early
      await book(f, 1, "now@example.com", f.otherTableId); // too late
      await book(f, 10, null, f.otherTableId); // no email

      const first = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(first.map((r) => [r.kind, r.customer_email])).toEqual([
        ["reminder", "priya@example.com"],
      ]);
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);

      await reschedule(f.userId, soon, null, 22);
      const again = (await claim()).filter(
        (r) => r.restaurant_id === f.restaurantId,
      );
      expect(again.map((r) => r.kind)).toEqual(["reminder"]);
    });

    it("logs every message with a reason, and degrades to a logged skip without email", async () => {
      const f = await fixture();
      await book(f, 12);
      expect(
        (await claim(false)).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      expect(await messages(f.restaurantId)).toEqual([
        { kind: "reminder", status: "skipped", reason: "email_not_configured" },
      ]);

      const g = await fixture();
      await book(g, 12);
      const [row] = (await claim()).filter(
        (r) => r.restaurant_id === g.restaurantId,
      );
      await db.asServiceRole((c) =>
        c.query(
          "select public.record_reservation_message($1, true, 're_1', null);",
          [row.message_id],
        ),
      );
      expect(await messages(g.restaurantId)).toEqual([
        { kind: "reminder", status: "sent", reason: "booking_reminder" },
      ]);
    });
  });

  describe("the no-show follow-up is opt-in", () => {
    async function noShow(
      f: Awaited<ReturnType<typeof fixture>>,
      consent: boolean,
    ) {
      const id = await book(f, 30);
      if (consent) {
        await db.asUser(f.userId, (c) =>
          c.query("select public.set_reservation_followup_consent($1, true);", [
            id,
          ]),
        );
      }
      await db.asUser(f.userId, (c) =>
        c.query("select public.transition_reservation_status($1, 'no_show');", [
          id,
        ]),
      );
      return id;
    }

    it("goes once to a guest who ticked the box, and never to one who didn't", async () => {
      await claim();
      const f = await fixture();
      await noShow(f, false);
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);

      const g = await fixture();
      await noShow(g, true);
      const sent = (await claim()).filter(
        (r) => r.restaurant_id === g.restaurantId,
      );
      expect(sent.map((r) => r.kind)).toEqual(["no_show_followup"]);
      expect(
        (await claim()).filter((r) => r.restaurant_id === g.restaurantId),
      ).toEqual([]);
      expect(await messages(g.restaurantId)).toEqual([
        {
          kind: "no_show_followup",
          status: "pending",
          reason: "no_show_opted_in",
        },
      ]);
    });

    it("is skipped, logged, for a guest who has unsubscribed from that restaurant", async () => {
      const f = await fixture();
      await db.admin.query(
        `insert into public.guests (restaurant_id, name, phone_e164, email, email_unsubscribed_at)
         values ($1, 'Priya', '+15550101010', 'Priya@Example.com', now());`,
        [f.restaurantId],
      );
      await noShow(f, true);
      expect(
        (await claim()).filter((r) => r.restaurant_id === f.restaurantId),
      ).toEqual([]);
      expect(await messages(f.restaurantId)).toEqual([
        { kind: "no_show_followup", status: "skipped", reason: "unsubscribed" },
      ]);
    });

    it("only the guest who asked, or that restaurant's front of house, can set the opt-in", async () => {
      const f = await fixture();
      const id = await book(f, 30);
      const other = await fixture();
      await expect(
        db.asUser(other.userId, (c) =>
          c.query("select public.set_reservation_followup_consent($1, true);", [
            id,
          ]),
        ),
      ).rejects.toThrow("RESERVATION_NOT_FOUND");
      const stranger = await db.createAuthUser();
      await expect(
        db.asUser(stranger, (c) =>
          c.query("select public.set_reservation_followup_consent($1, true);", [
            id,
          ]),
        ),
      ).rejects.toThrow("RESERVATION_NOT_FOUND");
    });
  });

  describe("access", () => {
    it("front of house reads its own log; kitchen and other restaurants read nothing; the sweep is service-role only", async () => {
      const f = await fixture();
      await book(f, 12);
      await claim();
      const kitchen = await db.createAuthUser();
      await addMember(db, f.restaurantId, kitchen, "kitchen");
      const other = await fixture();
      const read = (userId: string) =>
        db.asUser(userId, async (c) => {
          const { rows } = await c.query(
            "select kind from public.reservation_messages where restaurant_id = $1;",
            [f.restaurantId],
          );
          return rows;
        });
      expect(await read(f.userId)).toEqual([{ kind: "reminder" }]);
      expect(await read(kitchen)).toEqual([]);
      expect(await read(other.userId)).toEqual([]);
      for (const sql of [
        "select * from public.claim_reservation_messages(true, 50);",
        "select * from public.reservation_messages_candidates();",
        `select public.record_reservation_message('${crypto.randomUUID()}', true, null, null);`,
      ]) {
        await expect(db.asUser(f.userId, (c) => c.query(sql))).rejects.toThrow(
          /permission denied/i,
        );
      }
    });

    it("the hourly scheduler's gate opens for a due reminder", async () => {
      await claim();
      const due = () =>
        db.asServiceRole(async (c) => {
          const { rows } = await c.query<{ d: boolean }>(
            "select public.review_requests_due() as d;",
          );
          return rows[0].d;
        });
      expect(await due()).toBe(false);
      const f = await fixture();
      await book(f, 12);
      expect(await due()).toBe(true);
      await claim();
      expect(await due()).toBe(false);
    });
  });
});
