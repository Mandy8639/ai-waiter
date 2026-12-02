import "server-only";

import { emailConfig } from "@/lib/email/config";
import { sendWithResend } from "@/lib/email/resend";
import { renderWelcomeReward } from "@/lib/email/templates";
import { rewardExpiryLabel } from "./reward-core";
import { unsubscribeLinks } from "./unsubscribe-core";

/**
 * The emailed copy of a freshly issued welcome code (Growth Suite A2).
 *
 * Deliberately NOT the owner-email machinery (dispatch.ts): that sends
 * to restaurant users, claimed in email_dispatches against their user
 * ids. A guest is not a user. The dedupe here is structural instead —
 * issue_welcome_reward() mints a code exactly once per guest at a
 * time, this is only called for a fresh issuance, and the code itself
 * is Resend's idempotency key, so even a retried action cannot produce
 * a second copy.
 *
 * Consent is the caller's check, made against the database's own
 * record (issue_welcome_reward returns it); this file checks the rest:
 * an address exists and email is configured on this server. Never
 * throws — a failed email must not fail the capture it rode in on; the
 * guest already has the code on their screen.
 */
export async function sendWelcomeRewardEmail(options: {
  to: string;
  guestName: string;
  restaurantName: string;
  restaurantSlug: string;
  code: string;
  rewardLabel: string;
  expiresAt: string;
  /** The guest's own unsubscribe token (20261209090000), for the footer link and the one-click headers. */
  unsubscribeToken?: string | null;
}): Promise<{ sent: boolean }> {
  const config = emailConfig();
  if (!config) return { sent: false };
  const links = options.unsubscribeToken
    ? unsubscribeLinks(config.appUrl, options.unsubscribeToken)
    : null;
  try {
    const result = await sendWithResend({
      apiKey: config.apiKey,
      from: config.from,
      to: options.to,
      message: renderWelcomeReward({
        restaurantName: options.restaurantName,
        guestName: options.guestName,
        rewardLabel: options.rewardLabel,
        code: options.code,
        expiresLabel: rewardExpiryLabel(options.expiresAt),
        menuUrl: `${config.appUrl}/r/${options.restaurantSlug}/menu`,
        unsubscribeUrl: links?.pageUrl ?? null,
      }),
      headers: links?.headers,
      idempotencyKey: `welcome-reward:${options.code}`,
    });
    if (!result.ok) {
      console.info(
        JSON.stringify({
          event: "welcome_reward_email_failed",
          timestamp: new Date().toISOString(),
          error: result.error,
        }),
      );
    }
    return { sent: result.ok };
  } catch (error) {
    console.info(
      JSON.stringify({
        event: "welcome_reward_email_failed",
        timestamp: new Date().toISOString(),
        error: error instanceof Error ? error.message : String(error),
      }),
    );
    return { sent: false };
  }
}

/** Whether this server can send email at all — the hub's "needs setup" line reads it. */
export function rewardEmailConfigured(): boolean {
  return emailConfig() !== null;
}
