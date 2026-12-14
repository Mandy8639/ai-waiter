import "server-only";

import { emailConfig } from "@/lib/email/config";
import { sendWithResend } from "@/lib/email/resend";
import { escapeHtml } from "@/lib/email/templates";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/legal/support";
import type { FoundingTableApplication } from "./founding-table-core";

/**
 * The "a lead just landed" email (Founding Table lead capture).
 *
 * The row in founding_table_applications is the lead; this email is
 * only the tap on the shoulder, addressed to SUPPORT_CONTACT_EMAIL —
 * the same inbox the old mailto: form pointed at. Deliberately NOT
 * the owner-email machinery (src/lib/email/dispatch.ts): that sends
 * to restaurant users and claims each send in email_dispatches
 * against their user ids, and an applicant is not a user. The dedupe
 * here is structural, the welcome-reward shape
 * (src/lib/guests/reward-email.ts): one row is inserted once, this is
 * called once for it, and the row id is Resend's idempotency key.
 *
 * Never throws and never blocks the submission's success: with no
 * RESEND_API_KEY nothing is sent, and a failed send is logged, not
 * surfaced — the application is already saved either way.
 */
export async function notifyFoundingTableApplication(options: {
  applicationId: string;
  application: FoundingTableApplication;
}): Promise<{ sent: boolean }> {
  const config = emailConfig();
  if (!config) return { sent: false };

  const { application } = options;
  const lines: [string, string][] = [
    ["Restaurant", application.restaurant],
    ["Name", application.name],
    ["Phone", application.phone],
    ["Email", application.email],
    ["Location", application.location],
    ["How guests order today", application.ordering],
  ];

  try {
    const result = await sendWithResend({
      apiKey: config.apiKey,
      from: config.from,
      to: SUPPORT_CONTACT_EMAIL,
      message: {
        subject: `Founding Table application — ${application.restaurant}`,
        text: [
          "A new Founding Table application just came in on the site.",
          "",
          ...lines.map(([label, value]) => `${label}: ${value}`),
          "",
          "We promise a reply within 2 working days. The application is",
          "saved in founding_table_applications; this email is only the",
          "notification.",
        ].join("\n"),
        html: [
          "<p>A new Founding Table application just came in on the site.</p>",
          "<table>",
          ...lines.map(
            ([label, value]) =>
              `<tr><td style="padding:2px 12px 2px 0"><strong>${escapeHtml(label)}</strong></td><td>${escapeHtml(value)}</td></tr>`,
          ),
          "</table>",
          "<p>We promise a reply within 2 working days. The application is saved in founding_table_applications; this email is only the notification.</p>",
        ].join("\n"),
      },
      idempotencyKey: `founding-table:${options.applicationId}`,
    });
    if (!result.ok) {
      console.info(
        JSON.stringify({
          event: "founding_table_notify_failed",
          timestamp: new Date().toISOString(),
          error: result.error,
        }),
      );
    }
    return { sent: result.ok };
  } catch (error) {
    console.info(
      JSON.stringify({
        event: "founding_table_notify_failed",
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { sent: false };
  }
}
