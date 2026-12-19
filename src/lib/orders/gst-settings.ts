import "server-only";

import { createClient } from "@/lib/supabase/server";

export interface GstDisplay {
  /** The restaurant is in India, so its bill splits tax into CGST/SGST. */
  isIndia: boolean;
  /** The restaurant's GSTIN, printed on the receipt when set. */
  gstin: string | null;
  /** Menu prices already contain the tax; split lines are labelled included. */
  inclusive: boolean;
}

const NONE: GstDisplay = { isIndia: false, gstin: null, inclusive: false };

/**
 * The restaurant's GST display facts for guest bills. Display-only:
 * an unreadable row (or a database predating 20261219090000) returns
 * the no-GST shape and the bill keeps its single Tax line.
 */
export async function getGstDisplay(restaurantId: string): Promise<GstDisplay> {
  const supabase = await createClient();
  const { data } = await supabase
    .from("restaurants")
    .select("country, gstin, gst_inclusive")
    .eq("id", restaurantId)
    .maybeSingle();
  if (!data) return NONE;
  return {
    isIndia: data.country === "IN",
    gstin: data.gstin,
    inclusive: data.gst_inclusive,
  };
}
