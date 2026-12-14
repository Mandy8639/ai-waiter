import { NextResponse } from "next/server";
import { createAdminClient } from "@/lib/supabase/admin";
import { parseFoundingTableApplication } from "@/lib/marketing/founding-table-core";
import { notifyFoundingTableApplication } from "@/lib/marketing/founding-table-notify";

/**
 * Founding Table lead capture: where the marketing form posts.
 *
 * This replaces the mailto: stub, under which a lead whose owner never
 * pressed send in their own email draft simply vanished. Now the row
 * in founding_table_applications (20261213090000) is the lead, and the
 * notification email to the support inbox is a best-effort pointer at
 * it — its failure never fails the submission.
 *
 * The table is server-only (RLS on, no policies, privileges revoked),
 * so the write goes through the service-role client, the
 * platform_settings shape. That makes this handler the whole security
 * boundary, which is why it is strict: JSON only, a small body cap,
 * the core schema's lengths/email/ordering checks, unknown keys
 * refused, and a honeypot that answers a script with a quiet success
 * and stores nothing.
 *
 * Throttling follows the codebase's count-over-a-window pattern
 * (guest capture, session creation) rather than IP address — see
 * docs/production-audit.md ("Why not IP address") — scoped here to
 * the applicant's email: five applications an hour from one address
 * is already generous for a form a restaurant fills in once. It fails
 * open on a counting error, like the other throttles: this is an
 * abuse brake, not a security boundary, and the insert right after
 * it will surface a real database problem anyway.
 */
export const dynamic = "force-dynamic";

/** The whole payload is six short fields; anything near this is not the form. */
const MAX_BODY_BYTES = 8_192;

const RATE_LIMIT = { maxPerWindow: 5, windowMs: 60 * 60 * 1_000 };

/**
 * founding_table_applications postdates the hand-written
 * database.types.ts, so the admin client is narrowed to the two calls
 * this route makes — the model-settings.ts shape.
 */
interface ApplicationsTable {
  select: (
    columns: string,
    options: { count: "exact"; head: true },
  ) => {
    eq: (
      column: string,
      value: string,
    ) => {
      gte: (
        column: string,
        value: string,
      ) => Promise<{ count: number | null; error: unknown }>;
    };
  };
  insert: (row: Record<string, string>) => {
    select: (columns: string) => {
      single: () => Promise<{
        data: { id: string } | null;
        error: unknown;
      }>;
    };
  };
}

function applicationsTable(): ApplicationsTable {
  const admin = createAdminClient() as unknown as {
    from: (table: string) => ApplicationsTable;
  };
  return admin.from("founding_table_applications");
}

function failure(status: number, error: string, fieldErrors?: unknown) {
  return NextResponse.json(
    { ok: false, error, ...(fieldErrors ? { fieldErrors } : {}) },
    { status },
  );
}

export async function POST(request: Request) {
  const contentType = request.headers.get("content-type") ?? "";
  if (!contentType.includes("application/json")) {
    return failure(400, "Send the application as JSON.");
  }
  const contentLength = Number(request.headers.get("content-length") ?? 0);
  if (contentLength > MAX_BODY_BYTES) {
    return failure(413, "That application is too large to save.");
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return failure(400, "That application couldn't be read. Please try again.");
  }

  const parsed = parseFoundingTableApplication(body);
  if (!parsed.ok) {
    return failure(400, parsed.error, parsed.fieldErrors);
  }
  // A filled honeypot is a script, not a restaurant. Answer exactly
  // like a success and store nothing, so the script learns nothing.
  if (parsed.honeypotTripped) {
    return NextResponse.json({ ok: true }, { status: 201 });
  }

  const application = parsed.value;
  let table: ApplicationsTable;
  try {
    table = applicationsTable();
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "founding_table_application_failed",
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return failure(
      500,
      "We couldn't save your application just now. Please try again.",
    );
  }

  const since = new Date(Date.now() - RATE_LIMIT.windowMs).toISOString();
  const { count, error: countError } = await table
    .select("id", { count: "exact", head: true })
    .eq("email", application.email)
    .gte("created_at", since);
  if (!countError && (count ?? 0) >= RATE_LIMIT.maxPerWindow) {
    return failure(
      429,
      "We've already received a few applications from this email — we'll reply within 2 working days.",
    );
  }

  const { data, error } = await table
    .insert({ ...application })
    .select("id")
    .single();
  if (error || !data) {
    console.error(
      JSON.stringify({
        event: "founding_table_application_failed",
        timestamp: new Date().toISOString(),
        error:
          error instanceof Error
            ? error.message
            : JSON.stringify(error ?? "insert returned no row"),
      }),
    );
    return failure(
      500,
      "We couldn't save your application just now. Please try again.",
    );
  }

  // Best-effort by contract (founding-table-notify.ts never throws):
  // the row above is the lead, saved either way.
  await notifyFoundingTableApplication({
    applicationId: data.id,
    application,
  });

  return NextResponse.json({ ok: true }, { status: 201 });
}
