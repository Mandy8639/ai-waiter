import { NextResponse } from "next/server";
import { createClient } from "@/lib/supabase/server";
import { parseUnsubscribeToken } from "@/lib/guests/unsubscribe-core";

/**
 * RFC 8058 one-click unsubscribe (20261209090000): the address in a guest
 * email's List-Unsubscribe header. Mail clients POST here, with the body
 * "List-Unsubscribe=One-Click", when the guest presses the client's own
 * Unsubscribe button. POST only — a GET would let link scanners
 * unsubscribe people. The answer is the same whether or not the token
 * was known, so the endpoint can't be used to test tokens; the database
 * throttles unknown ones regardless.
 */
export const dynamic = "force-dynamic";

export async function POST(
  _request: Request,
  { params }: { params: Promise<{ token: string }> },
) {
  const token = parseUnsubscribeToken((await params).token);
  if (token) {
    const supabase = await createClient();
    const rpc = supabase.rpc.bind(supabase) as unknown as (
      fn: string,
      args: Record<string, unknown>,
    ) => Promise<unknown>;
    await rpc("unsubscribe_guest_email", { p_token: token });
  }
  return NextResponse.json({ ok: true });
}
