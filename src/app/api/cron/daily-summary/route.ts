import { NextResponse } from "next/server";
import { isAuthorizedCronRequest } from "@/lib/email/cron-auth";
import { runDailySummaries, runWeeklyDigests } from "@/lib/email/dispatch";

/**
 * The owners' daily summary email (phase F), run once a day by Vercel Cron
 * (vercel.json) — and, on each restaurant's own Monday, the weekly digest
 * (20261208090000).
 *
 * Vercel sends `Authorization: Bearer $CRON_SECRET` with every scheduled
 * call. Anything else is refused — with no CRON_SECRET set, everything is,
 * so a deployment that forgot the secret sends nothing rather than letting
 * the public trigger it.
 *
 * Safe to call twice: Vercel's scheduler occasionally delivers a run more
 * than once, and every email is claimed in email_dispatches before it is
 * sent (src/lib/email/send-core.ts).
 */
export const dynamic = "force-dynamic";
export const maxDuration = 60;

export async function GET(request: Request) {
  if (
    !isAuthorizedCronRequest(
      request.headers.get("authorization"),
      process.env.CRON_SECRET,
    )
  ) {
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  }

  try {
    const run = await runDailySummaries();
    // The Monday digest (20261208090000) rides the same daily run: it
    // acts only for restaurants where it is Monday, and a failure there
    // must not hide that the daily summaries went out.
    const weekly = await runWeeklyDigests().catch((failure: unknown) => {
      console.error(
        JSON.stringify({
          event: "email_weekly_digest_failed",
          timestamp: new Date().toISOString(),
          message: failure instanceof Error ? failure.message : String(failure),
        }),
      );
      return null;
    });
    return NextResponse.json({ ...run, weekly });
  } catch (error) {
    console.error(
      JSON.stringify({
        event: "email_daily_summary_failed",
        timestamp: new Date().toISOString(),
        message: error instanceof Error ? error.message : String(error),
      }),
    );
    return NextResponse.json({ error: "failed" }, { status: 500 });
  }
}
