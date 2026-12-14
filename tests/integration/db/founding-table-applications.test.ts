// @vitest-environment node
//
// founding_table_applications (20261213090000): leads from the
// marketing site. Only the server writes or reads them — an applicant's
// phone and email are not another restaurant's business, and a
// signed-out visitor must not be able to enumerate who applied.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDb, type TestDb } from "./setup";

const APPLICATION = {
  restaurant: "Nashta",
  name: "Mary Garcia",
  phone: "(555) 123-4567",
  email: "mary@example.com",
  location: "Jersey City",
  ordering: "Servers take every order",
};

async function insertAsServiceRole(db: TestDb, email: string) {
  return db.asServiceRole((c) =>
    c.query<{ id: string; status: string; created_at: string }>(
      `insert into public.founding_table_applications
         (restaurant, name, phone, email, location, ordering)
       values ($1, $2, $3, $4, $5, $6)
       returning id, status, created_at;`,
      [
        APPLICATION.restaurant,
        APPLICATION.name,
        APPLICATION.phone,
        email,
        APPLICATION.location,
        APPLICATION.ordering,
      ],
    ),
  );
}

describe("founding table applications", () => {
  let db: TestDb;
  let ownerId: string;

  beforeAll(async () => {
    db = await createTestDb();
    ownerId = await db.createAuthUser();
  });

  afterAll(async () => {
    await db.close();
  });

  it("stores an application as the service role, status 'new'", async () => {
    const { rows } = await insertAsServiceRole(db, "first@example.com");
    expect(rows).toHaveLength(1);
    expect(rows[0].status).toBe("new");
    expect(rows[0].created_at).toBeTruthy();
  });

  // Two layers stop them: the migration revokes the table privileges,
  // and RLS is on with no policy. This harness re-grants every table
  // after the migrations (setup.ts, standing in for Supabase's
  // defaults), so what is checked here is the layer that holds even
  // if a grant comes back: no rows visible, no write accepted. The
  // platform-settings test makes the same point the same way.
  it("is invisible and unwritable to a signed-in user", async () => {
    await insertAsServiceRole(db, "hidden@example.com");
    const read = await db
      .asUser(ownerId, (c) =>
        c.query("select * from public.founding_table_applications;"),
      )
      .catch(() => ({ rows: [] }));
    expect(read.rows).toEqual([]);
    await expect(
      db.asUser(ownerId, (c) =>
        c.query(
          `insert into public.founding_table_applications
             (restaurant, name, phone, email, location, ordering)
           values ('X', 'Y', '5551234567', 'x@example.com', 'Z', 'At the counter');`,
        ),
      ),
    ).rejects.toThrow(/row-level security|permission denied/);
    await expect(
      db.asUser(ownerId, (c) =>
        c.query(
          "update public.founding_table_applications set status = 'accepted' returning id;",
        ),
      ),
    ).resolves.toMatchObject({ rows: [] });
  });

  it("is invisible and unwritable to a signed-out visitor", async () => {
    const read = await db
      .asAnon((c) =>
        c.query("select * from public.founding_table_applications;"),
      )
      .catch(() => ({ rows: [] }));
    expect(read.rows).toEqual([]);
    await expect(
      db.asAnon((c) =>
        c.query(
          `insert into public.founding_table_applications
             (restaurant, name, phone, email, location, ordering)
           values ('X', 'Y', '5551234567', 'x@example.com', 'Z', 'At the counter');`,
        ),
      ),
    ).rejects.toThrow(/row-level security|permission denied/);
  });

  it("holds the form's shape: ordering set, email shape, status set", async () => {
    await expect(
      db.admin.query(
        `insert into public.founding_table_applications
           (restaurant, name, phone, email, location, ordering)
         values ('X', 'Y', '5551234567', 'x@example.com', 'Z', 'Carrier pigeon');`,
      ),
    ).rejects.toThrow(/ordering_valid/);
    await expect(
      db.admin.query(
        `insert into public.founding_table_applications
           (restaurant, name, phone, email, location, ordering)
         values ('X', 'Y', '5551234567', 'not-an-email', 'Z', 'At the counter');`,
      ),
    ).rejects.toThrow(/email_shape/);
    await expect(
      db.admin.query(
        `insert into public.founding_table_applications
           (restaurant, name, phone, email, location, ordering, status)
         values ('X', 'Y', '5551234567', 'x@example.com', 'Z', 'At the counter', 'whatever');`,
      ),
    ).rejects.toThrow(/status_valid/);
  });
});
