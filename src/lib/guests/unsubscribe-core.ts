/**
 * One-click unsubscribe for guest email
 * (20261209090000_guest_email_unsubscribe.sql). Pure: no `server-only`,
 * unit-tested in tests/unit/guest-unsubscribe.test.ts.
 *
 * Two addresses per guest, on purpose:
 *   - /unsubscribe/<token>, the link in the email's footer: a page that
 *     asks once and stops on a button press. Never on the GET itself —
 *     mail scanners and link previews fetch every link in an email, and
 *     a GET that unsubscribed would unsubscribe people who never clicked.
 *   - /api/unsubscribe/<token>, the RFC 8058 one-click address in the
 *     List-Unsubscribe header: mail clients POST to it (with
 *     "List-Unsubscribe=One-Click") when the guest presses their own
 *     Unsubscribe button. Scanners don't POST.
 */

const UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

/** A token from a URL, or null when it can't be one (no database call for junk). */
export function parseUnsubscribeToken(
  value: string | undefined | null,
): string | null {
  const token = (value ?? "").trim().toLowerCase();
  return UUID.test(token) ? token : null;
}

export interface UnsubscribeLinks {
  /** The footer link: a page with one button. */
  pageUrl: string;
  /** The headers that give mail clients their own one-click Unsubscribe. */
  headers: Record<string, string>;
}

export function unsubscribeLinks(
  appUrl: string,
  token: string,
): UnsubscribeLinks {
  const base = appUrl.replace(/\/$/, "");
  return {
    pageUrl: `${base}/unsubscribe/${token}`,
    headers: {
      "List-Unsubscribe": `<${base}/api/unsubscribe/${token}>`,
      "List-Unsubscribe-Post": "List-Unsubscribe=One-Click",
    },
  };
}
