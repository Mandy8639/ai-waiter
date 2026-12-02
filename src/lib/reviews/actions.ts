"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { createClient } from "@/lib/supabase/server";
import { parseGoogleReviewUrl } from "./core";

export interface ReviewLinkFormState {
  error?: string;
  success?: boolean;
  /** What the field should show next: the cleaned link, or what was typed when it was refused (React resets the form after every submit). */
  value?: string;
}

/** Settings: save or clear the restaurant's Google review link. */
export async function updateGoogleReviewUrl(
  restaurantId: string,
  _prev: ReviewLinkFormState,
  formData: FormData,
): Promise<ReviewLinkFormState> {
  const auth = await authorizeRestaurantAction(restaurantId, [
    "owner",
    "manager",
  ]);
  if (!auth.ok) return { error: auth.error };

  const typed = String(formData.get("url") ?? "");
  const parsed = parseGoogleReviewUrl(typed);
  if (!parsed.ok) return { error: parsed.error, value: typed };

  // google_review_url postdates database.types.ts.
  const from = auth.context.supabase.from.bind(
    auth.context.supabase,
  ) as unknown as (table: string) => {
    update: (values: Record<string, unknown>) => {
      eq: (
        column: string,
        value: string,
      ) => Promise<{ error: { message: string } | null }>;
    };
  };
  const { error } = await from("restaurants")
    .update({ google_review_url: parsed.url })
    .eq("id", restaurantId);
  if (error) {
    return {
      error: "That link couldn't be saved. Please try again.",
      value: typed,
    };
  }

  revalidatePath("/dashboard/settings");
  // The same link drives the review-request automation (Growth Suite A3).
  revalidatePath("/dashboard/automations");
  return { success: true, value: parsed.url ?? "" };
}

/**
 * A diner opened the review link from an order page. Fire and forget: the
 * database records it only if the caller can see that order, and never
 * says why not.
 */
export async function recordGoogleReviewTap(orderId: string): Promise<void> {
  if (!z.string().uuid().safeParse(orderId).success) return;
  const supabase = await createClient();
  const rpc = supabase.rpc.bind(supabase) as unknown as (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<unknown>;
  await rpc("record_google_review_tap", { p_order_id: orderId });
}
