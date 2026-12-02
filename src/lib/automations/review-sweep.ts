import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfig } from "@/lib/email/config";
import { alertGuestRecovery } from "@/lib/email/dispatch";
import { sendWithResend } from "@/lib/email/resend";
import { renderReviewRequest } from "@/lib/email/templates";
import { draftApology } from "./apology-draft";
import { routeReviewRequest, templateApology } from "./review-core";
import { unsubscribeLinks } from "@/lib/guests/unsubscribe-core";

/**
 * The review sweep (Growth Suite A3), the I/O half: one call to
 * claim_review_requests() decides and logs every due visit in the
 * database, then this sends what it was handed.
 *
 * WHY THE SERVICE-ROLE CLIENT. The same reason as the daily summary
 * (src/lib/email/dispatch.ts): a scheduled job acts for nobody, so
 * there is no auth.uid() for RLS to reason about. This file is not a
 * server action and is imported only by the cron route, which checks
 * its secret first (tests/unit/review-requests-core.test.ts pins both).
 *
 * THE RULES, IN ORDER:
 *   1. THE DATABASE DECIDES AND CLAIMS. Once per visit is a unique index,
 *      so an overlapping run (Vercel and pg_cron firing together) gets
 *      nothing the other already took.
 *   2. THIS FILE AGREES OR SENDS NOTHING. Every ask is re-routed through
 *      routeReviewRequest(); a disagreement is logged as a failure with
 *      its reason, never sent.
 *   3. NO EMAIL, NO PRETENDING. With RESEND_API_KEY unset the database
 *      logs each would-be ask as skipped (email_not_configured), the hub
 *      says "needs setup", and owner alerts still appear on the
 *      dashboard.
 *   4. NEVER THROWS PER ROW. One guest's failed email is logged on that
 *      guest's row and the run carries on.
 */

type Admin = ReturnType<typeof createAdminClient>;

function rpcOf(admin: Admin) {
  // database.types.ts predates 20261205090000.
  return admin.rpc.bind(admin) as unknown as (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
}

function log(event: string, fields: Record<string, unknown>) {
  // Never logs an address or a guest's name.
  console.info(
    JSON.stringify({ event, timestamp: new Date().toISOString(), ...fields }),
  );
}

interface ClaimRow {
  action: "send_review" | "owner_alert" | "skipped";
  send_id: string;
  alert_id: string | null;
  restaurant_id: string;
  restaurant_name: string;
  guest_name: string;
  guest_email: string | null;
  order_id: string;
  order_number: number;
  rating: number | null;
  feedback_comment: string | null;
  review_url: string | null;
  reason: string;
  email_consent: boolean;
}

export interface ReviewSweepRun {
  emailConfigured: boolean;
  claimed: number;
  sent: number;
  failed: number;
  skipped: number;
  alerts: number;
  aiDrafts: number;
}

/** How many alerts per run get a free-model draft; the rest get the template now and an AI redraft is one tap on the hub. */
const AI_DRAFTS_PER_RUN = 2;
const AI_DRAFT_BUDGET_MS = 15_000;

export async function runReviewRequestSweep(): Promise<ReviewSweepRun> {
  const config = emailConfig();
  const run: ReviewSweepRun = {
    emailConfigured: config !== null,
    claimed: 0,
    sent: 0,
    failed: 0,
    skipped: 0,
    alerts: 0,
    aiDrafts: 0,
  };

  const admin = createAdminClient();
  const rpc = rpcOf(admin);
  const { data, error } = await rpc("claim_review_requests", {
    p_email_configured: config !== null,
    p_limit: 50,
  });
  if (error) throw new Error(error.message);
  const rows = (Array.isArray(data) ? data : []) as ClaimRow[];
  run.claimed = rows.length;

  let aiDraftsLeft = AI_DRAFTS_PER_RUN;

  for (const row of rows) {
    try {
      if (row.action === "skipped") {
        run.skipped += 1;
        continue;
      }

      if (row.action === "owner_alert" && row.alert_id) {
        run.alerts += 1;
        const context = {
          restaurantName: row.restaurant_name,
          guestName: row.guest_name,
          rating: row.rating ?? 1,
          comment: row.feedback_comment,
        };
        let draft = { text: templateApology(context), source: "template" };
        if (aiDraftsLeft > 0) {
          aiDraftsLeft -= 1;
          draft = await draftApology(context, {
            restaurantId: row.restaurant_id,
            budgetMs: AI_DRAFT_BUDGET_MS,
            maxAttempts: 2,
          });
          if (draft.source === "ai") run.aiDrafts += 1;
        }
        await rpc("set_recovery_alert_draft", {
          p_alert_id: row.alert_id,
          p_draft: draft.text,
          p_source: draft.source,
        });
        await alertGuestRecovery({
          restaurantId: row.restaurant_id,
          alertId: row.alert_id,
          restaurantName: row.restaurant_name,
          guestName: row.guest_name,
          rating: row.rating ?? 1,
          comment: row.feedback_comment,
          orderNumber: row.order_number,
          draft: draft.text,
          // A late rating (20261211090000): its review ask was already
          // decided, so the email mustn't say it's on hold.
          reviewHeld: row.reason !== "late_feedback",
        });
        continue;
      }

      // send_review: the database claimed it; this file must agree.
      const released =
        row.reason === "released_by_owner" || row.reason === "hold_expired"
          ? row.reason
          : null;
      const route = routeReviewRequest({
        automationEnabled: true,
        reviewUrl: row.review_url,
        guestEmail: row.guest_email,
        emailConsent: row.email_consent,
        minRating: row.rating,
        emailConfigured: config !== null,
        released,
      });
      if (
        route.action !== "send" ||
        !config ||
        !row.guest_email ||
        !row.review_url
      ) {
        run.failed += 1;
        await rpc("record_automation_send", {
          p_send_id: row.send_id,
          p_ok: false,
          p_provider_message_id: null,
          p_error: `not sent: decision_mismatch (${route.reason})`,
        });
        log("review_request_mismatch", {
          restaurant_id: row.restaurant_id,
          send_id: row.send_id,
          reason: route.reason,
        });
        continue;
      }

      // Every guest email carries its way out (20261209090000).
      const { data: token } = await rpc("guest_unsubscribe_token_for_send", {
        p_send_id: row.send_id,
      });
      const links =
        typeof token === "string"
          ? unsubscribeLinks(config.appUrl, token)
          : null;
      const result = await sendWithResend({
        apiKey: config.apiKey,
        from: config.from,
        to: row.guest_email,
        message: renderReviewRequest({
          restaurantName: row.restaurant_name,
          guestName: row.guest_name,
          reviewUrl: row.review_url,
          unsubscribeUrl: links?.pageUrl ?? null,
        }),
        headers: links?.headers,
        // The send row is the once-per-visit claim; Resend drops a repeat
        // of the same key, so a crash between send and record can't
        // produce a second copy either.
        idempotencyKey: `review-request:${row.send_id}`,
      });
      await rpc("record_automation_send", {
        p_send_id: row.send_id,
        p_ok: result.ok,
        p_provider_message_id: result.ok ? result.id : null,
        p_error: result.ok ? null : result.error,
      });
      if (result.ok) run.sent += 1;
      else run.failed += 1;
    } catch (error) {
      run.failed += 1;
      log("review_request_row_error", {
        restaurant_id: row.restaurant_id,
        send_id: row.send_id,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  }

  log("review_request_sweep", { ...run });
  return run;
}
