"use server";

import { createClient } from "@/lib/supabase/server";
import { parseUnsubscribeToken } from "./unsubscribe-core";

/**
 * The button on /unsubscribe/<token> (20261209090000). The token is the
 * whole credential and unsubscribe_guest_email() does the rest — it is
 * idempotent, throttled on unknown tokens, and can only ever stop email,
 * so there is nothing here to authorise beyond the token's shape.
 */
export interface UnsubscribeState {
  done?: boolean;
  restaurantName?: string;
  error?: string;
}

export async function unsubscribeGuest(
  token: string,
  _prev: UnsubscribeState,
): Promise<UnsubscribeState> {
  const parsed = parseUnsubscribeToken(token);
  if (!parsed) return { error: "This unsubscribe link isn't valid." };
  const supabase = await createClient();
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: unknown }>;
  const { data, error } = await rpc("unsubscribe_guest_email", {
    p_token: parsed,
  });
  if (error || typeof data !== "string") {
    return {
      error:
        "This unsubscribe link isn't valid any more. If you keep getting emails, reply to one and the restaurant can remove you.",
    };
  }
  return { done: true, restaurantName: data };
}
