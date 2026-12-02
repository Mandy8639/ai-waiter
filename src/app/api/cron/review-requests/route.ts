import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/email/cron-auth";
import { runReviewRequestSweep } from "@/lib/automations/review-sweep";
import { runReservationMessages } from "@/lib/reservations/message-sweep";

/**
 * The hourly guest-messages sweep: review requests & recovery (Growth
 * Suite A3, src/lib/automations/review-sweep.ts) and reservation
 * reminders / no-show follow-ups (20261210090000,
 * src/lib/reservations/message-sweep.ts).
 *
 * Two schedulers call it, each with its own secret:
 *   - Supabase pg_cron, hourly and only while a visit is due
 *     (20261205090000_guest_review_requests.sql), with
 *     `Authorization: Bearer $REVIEW_REQUESTS_SECRET` — the secret lives
 *     in Vercel and, as the same value, in Supabase Vault. This is what
 *     makes "about two hours after the meal" true.
 *   - Vercel Cron, once a day (vercel.json; the Hobby plan allows no
 *     more), with `Authorization: Bearer $CRON_SECRET` — the backstop, so
 *     a deployment without the Vault secrets still asks every guest,
 *     later.
 * Anything else is refused; with neither secret set, everything is.
 *
 * Safe to call twice at once: claim_review_requests() claims each visit
 * under a unique index, so an overlapping call sends nothing a second
 * time.
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

async function handle(request: Request) {
  const authorization = request.headers.get("authorization");
  if (
    !isAuthorizedCronRequest(authorization, process.env.CRON_SECRET) &&
    !isAuthorizedCronRequest(authorization, process.env.REVIEW_REQUESTS_SECRET)
  ) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const run = await runReviewRequestSweep();
    // The same hourly guest-messages run sends reservation reminders and
    // no-show follow-ups (20261210090000); a failure there must not hide
    // the review sweep's result.
    const reservations = await runReservationMessages().catch(
      (failure: unknown) => {
        console.error(
          JSON.stringify({
            event: "reservation_messages_failed",
            timestamp: new Date().toISOString(),
            message:
              failure instanceof Error ? failure.message : String(failure),
          }),
        );
        return null;
      },
    );
    return NextResponse.json({ ...run, reservations });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "review_request_sweep_failed",
        timestamp: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}

export const GET = handle;
export const POST = handle;
