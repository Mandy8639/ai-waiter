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
 * The AI waiter watchdog (20261206090000), against the real migration:
 * a troubled waiter turn is logged against the diner's own session's
 * restaurant and table (never one named by the caller), capped per
 * session, readable only by that restaurant's owners and managers, and
 * counted per local day for the daily summary by the service role only.
 */
describe("AI waiter watchdog", () => {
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
    const tableId = await createTable(db, restaurantId);
    const diner = await createCustomerSession(db, restaurantId, tableId);
    return { restaurantId, ownerId, tableId, ...diner };
  }

  const record = (userId: string, kind = "provider_error") =>
    db.asUser(userId, async (c) => {
      const { rows } = await c.query<{ ok: boolean }>(
        "select public.record_ai_waiter_incident($1, 1234, 'model-x') as ok;",
        [kind],
      );
      return rows[0].ok;
    });

  it("logs against the diner's own session's restaurant and table", async () => {
    const f = await fixture();
    expect(await record(f.userId)).toBe(true);
    const { rows } = await db.admin.query(
      "select restaurant_id, table_id, session_id, kind, latency_ms, model from public.ai_waiter_incidents where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect(rows).toEqual([
      {
        restaurant_id: f.restaurantId,
        table_id: f.tableId,
        session_id: f.sessionId,
        kind: "provider_error",
        latency_ms: 1234,
        model: "model-x",
      },
    ]);
  });

  it("records nothing for someone with no active session", async () => {
    const f = await fixture();
    const stranger = await db.createAuthUser();
    expect(await record(stranger)).toBe(false);
    await db.admin.query(
      "update public.customer_sessions set status = 'closed' where id = $1;",
      [f.sessionId],
    );
    expect(await record(f.userId)).toBe(false);
    const { rows } = await db.admin.query(
      "select 1 from public.ai_waiter_incidents where restaurant_id = $1;",
      [f.restaurantId],
    );
    expect(rows).toEqual([]);
  });

  it("refuses an unknown kind", async () => {
    const f = await fixture();
    await expect(record(f.userId, "made_up")).rejects.toThrow(
      "AI_INCIDENT_INVALID_KIND",
    );
  });

  it("caps each session at 30 an hour, quietly", async () => {
    const f = await fixture();
    for (let i = 0; i < 30; i += 1) {
      expect(await record(f.userId, "slow_reply")).toBe(true);
    }
    expect(await record(f.userId, "slow_reply")).toBe(false);
    const { rows } = await db.admin.query<{ n: number }>(
      "select count(*)::int as n from public.ai_waiter_incidents where session_id = $1;",
      [f.sessionId],
    );
    expect(rows[0].n).toBe(30);
  });

  it("owners and managers read their own; staff, other owners and diners read nothing", async () => {
    const a = await fixture();
    await record(a.userId);
    const manager = await db.createAuthUser();
    await addMember(db, a.restaurantId, manager, "manager");
    const staff = await db.createAuthUser();
    await addMember(db, a.restaurantId, staff, "staff");
    const b = await fixture();

    const read = (userId: string) =>
      db.asUser(userId, async (c) => {
        const { rows } = await c.query(
          "select kind from public.ai_waiter_incidents where restaurant_id = $1;",
          [a.restaurantId],
        );
        return rows;
      });
    expect(await read(a.ownerId)).toEqual([{ kind: "provider_error" }]);
    expect(await read(manager)).toEqual([{ kind: "provider_error" }]);
    expect(await read(staff)).toEqual([]);
    expect(await read(b.ownerId)).toEqual([]);
    expect(await read(a.userId)).toEqual([]);
  });

  it("has no direct write path", async () => {
    const f = await fixture();
    await expect(
      db.asUser(f.ownerId, (c) =>
        c.query(
          "insert into public.ai_waiter_incidents (restaurant_id, kind) values ($1, 'slow_reply');",
          [f.restaurantId],
        ),
      ),
    ).rejects.toThrow(/row-level security/);
  });

  it("counts a local day for the daily summary, service role only", async () => {
    const f = await fixture();
    await record(f.userId);
    await record(f.userId, "no_answer");
    const { rows: today } = await db.admin.query<{ day: string }>(
      "select (now() at time zone r.timezone)::date::text as day from public.restaurants r where r.id = $1;",
      [f.restaurantId],
    );
    const count = await db.asServiceRole(async (c) => {
      const { rows } = await c.query<{ n: number }>(
        "select public.count_ai_waiter_incidents($1, $2::date) as n;",
        [f.restaurantId, today[0].day],
      );
      return rows[0].n;
    });
    expect(count).toBe(2);
    await expect(
      db.asUser(f.ownerId, (c) =>
        c.query("select public.count_ai_waiter_incidents($1, current_date);", [
          f.restaurantId,
        ]),
      ),
    ).rejects.toThrow(/permission denied/i);
    await expect(
      db.asAnon((c) =>
        c.query(
          "select public.record_ai_waiter_incident('slow_reply', 1, null);",
        ),
      ),
    ).rejects.toThrow(/permission denied/i);
  });
});
