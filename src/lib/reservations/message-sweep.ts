import "server-only";

import { createAdminClient } from "@/lib/supabase/admin";
import { emailConfig } from "@/lib/email/config";
import { sendWithResend } from "@/lib/email/resend";
import {
  renderNoShowFollowup,
  renderReservationReminder,
} from "@/lib/email/templates";
import { formatReservationTime } from "./timezone";

/**
 * Reservation reminders and the no-show follow-up (20261210090000), the
 * I/O half. claim_reservation_messages() decides and logs each due
 * message once in the database; this sends what it was handed and
 * records the result. Runs inside the hourly guest-messages sweep (the
 * review-requests cron route, which checks its secret first) with the
 * service-role client, for the reason the review sweep does: a scheduled
 * job acts for nobody. Never throws per message.
 */

interface Claimed {
  message_id: string;
  kind: "reminder" | "no_show_followup";
  restaurant_id: string;
  restaurant_name: string;
  restaurant_slug: string;
  timezone: string;
  customer_name: string;
  customer_email: string;
  party_size: number;
  reservation_time: string;
}

export interface ReservationMessageRun {
  emailConfigured: boolean;
  claimed: number;
  sent: number;
  failed: number;
}

export async function runReservationMessages(): Promise<ReservationMessageRun> {
  const config = emailConfig();
  const run: ReservationMessageRun = {
    emailConfigured: config !== null,
    claimed: 0,
    sent: 0,
    failed: 0,
  };
  const admin = createAdminClient();
  const rpc = admin.rpc.bind(admin) as unknown as (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;

  // Without email, the claim logs each due message as skipped
  // (email_not_configured) and hands back nothing to send.
  const { data, error } = await rpc("claim_reservation_messages", {
    p_email_configured: config !== null,
    p_limit: 50,
  });
  if (error) throw new Error(error.message);
  const rows = (Array.isArray(data) ? data : []) as Claimed[];
  run.claimed = rows.length;
  if (!config) return run;

  for (const row of rows) {
    try {
      const whenLabel = formatReservationTime(
        row.reservation_time,
        row.timezone,
      );
      const message =
        row.kind === "reminder"
          ? renderReservationReminder({
              restaurantName: row.restaurant_name,
              guestName: row.customer_name,
              whenLabel,
              partySize: row.party_size,
              restaurantUrl: `${config.appUrl}/r/${row.restaurant_slug}`,
            })
          : renderNoShowFollowup({
              restaurantName: row.restaurant_name,
              guestName: row.customer_name,
              whenLabel,
              rebookUrl: `${config.appUrl}/r/${row.restaurant_slug}/reserve`,
            });
      const result = await sendWithResend({
        apiKey: config.apiKey,
        from: config.from,
        to: row.customer_email,
        message,
        idempotencyKey: `reservation-${row.kind}:${row.message_id}`,
      });
      await rpc("record_reservation_message", {
        p_message_id: row.message_id,
        p_ok: result.ok,
        p_provider_message_id: result.ok ? result.id : null,
        p_error: result.ok ? null : result.error,
      });
      if (result.ok) run.sent += 1;
      else run.failed += 1;
    } catch (failure) {
      run.failed += 1;
      console.info(
        JSON.stringify({
          event: "reservation_message_error",
          timestamp: new Date().toISOString(),
          message_id: row.message_id,
          message: failure instanceof Error ? failure.message : String(failure),
        }),
      );
    }
  }
  return run;
}
