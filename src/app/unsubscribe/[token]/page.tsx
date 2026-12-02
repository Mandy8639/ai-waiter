import type { Metadata } from "next";
import { createClient } from "@/lib/supabase/server";
import { PRIVATE_PAGE_ROBOTS } from "@/lib/seo/metadata";
import { unsubscribeGuest } from "@/lib/guests/unsubscribe-actions";
import { parseUnsubscribeToken } from "@/lib/guests/unsubscribe-core";
import { UnsubscribeButton } from "./unsubscribe-button";

export const metadata: Metadata = {
  title: "Unsubscribe — Tableside",
  robots: PRIVATE_PAGE_ROBOTS,
};

/**
 * The link in a guest email's footer (20261209090000). Asks once and
 * stops on the button, never on this GET: mail scanners and link
 * previews fetch every link in an email, and they must not unsubscribe
 * anyone. Mail clients' own one-click button POSTs to
 * /api/unsubscribe/<token> instead.
 */
export default async function UnsubscribePage({
  params,
}: {
  params: Promise<{ token: string }>;
}) {
  const { token: raw } = await params;
  const token = parseUnsubscribeToken(raw);

  let restaurantName: string | null = null;
  let already = false;
  if (token) {
    const supabase = await createClient();
    const rpc = supabase.rpc.bind(supabase) as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: unknown }>;
    const { data } = await rpc("guest_unsubscribe_preview", {
      p_token: token,
    });
    const row = Array.isArray(data)
      ? (data[0] as
          | { restaurant_name: string; already_unsubscribed: boolean }
          | undefined)
      : undefined;
    if (row) {
      restaurantName = row.restaurant_name;
      already = row.already_unsubscribed;
    }
  }

  return (
    <div className="flex flex-1 items-center justify-center px-6 py-24">
      <main className="flex w-full max-w-md flex-col items-center gap-4 text-center">
        {!token || !restaurantName ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">
              This link isn&apos;t valid
            </h1>
            <p className="text-muted-foreground text-sm">
              It may have been copied incompletely. If you keep getting emails
              you don&apos;t want, reply to one and the restaurant can remove
              you.
            </p>
          </>
        ) : already ? (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">
              You&apos;re unsubscribed
            </h1>
            <p className="text-muted-foreground text-sm">
              {restaurantName} won&apos;t email you. Nothing else to do.
            </p>
          </>
        ) : (
          <>
            <h1 className="text-2xl font-semibold tracking-tight">
              Stop emails from {restaurantName}?
            </h1>
            <p className="text-muted-foreground text-sm">
              You&apos;ll stop getting review requests, reward codes and other
              emails from {restaurantName}. Your visits and any points or codes
              you have stay yours.
            </p>
            <UnsubscribeButton
              action={unsubscribeGuest.bind(null, token)}
              restaurantName={restaurantName}
            />
          </>
        )}
      </main>
    </div>
  );
}
