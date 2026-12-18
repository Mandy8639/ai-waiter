import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken, parseTokenKey } from "@/lib/pos/token-crypto";
import {
  parsePaymentLinkResponse,
  type RazorpayPaymentLinkRequest,
} from "./checkout-core";

/**
 * Razorpay's API, spoken with the restaurant's own keys.
 *
 * There is no platform Razorpay account in this design: every call
 * authenticates as the restaurant whose connection is stored in
 * restaurant_razorpay_connections (20261215090000), with the Key Secret
 * decrypted only here, server-side, at call time. Money moves on the
 * restaurant's account and settles to its bank; Tableside never holds
 * it and takes no cut.
 */

const RAZORPAY_API_BASE = "https://api.razorpay.com/v1";

export class RazorpayError extends Error {
  readonly detail?: string;
  constructor(message: string, detail?: string) {
    super(message);
    this.name = "RazorpayError";
    this.detail = detail;
  }
}

/**
 * createAdminClient() returns the generated Database type, which
 * doesn't know the Razorpay tables yet (20261215090000 is newer than
 * the last regeneration). Until the types catch up, work through the
 * untyped client — the same bridge src/lib/pos/square/api.ts uses.
 */
function adminClient(): SupabaseClient {
  return createAdminClient() as unknown as SupabaseClient;
}

export interface RazorpayPaymentContext {
  restaurantId: string;
  restaurantName: string;
  keyId: string;
  keySecret: string;
  /** Set when a checkout is already open for this payment (the diner went back, or double-tapped). */
  existingCheckoutUrl: string | null;
  /** The payment row's frozen total, read fresh from the database — checkout re-checks its request against these. */
  totalAmount: string;
  currency: string;
}

/**
 * Everything opening a checkout needs, loaded with the service key
 * after the caller (a server action) has started the payment through
 * the diner's own client. Throws RazorpayError with a diner-safe
 * message when the payment or the connection isn't usable.
 */
export async function razorpayPaymentContext(
  paymentId: string,
): Promise<RazorpayPaymentContext> {
  const admin = adminClient();
  const { data: payment, error: paymentError } = await admin
    .from("order_payments")
    .select(
      "restaurant_id, status, total_amount, currency, razorpay_checkout_url",
    )
    .eq("id", paymentId)
    .maybeSingle();
  if (paymentError) {
    throw new RazorpayError(
      "Couldn't load this payment.",
      paymentError.message,
    );
  }
  if (!payment || payment.status !== "pending") {
    throw new RazorpayError("This payment can't be started.");
  }

  const [{ data: connection, error: connectionError }, { data: restaurant }] =
    await Promise.all([
      admin
        .from("restaurant_razorpay_connections")
        .select("key_id, key_secret_enc")
        .eq("restaurant_id", payment.restaurant_id)
        .maybeSingle(),
      admin
        .from("restaurants")
        .select("name")
        .eq("id", payment.restaurant_id)
        .maybeSingle(),
    ]);
  if (connectionError) {
    throw new RazorpayError(
      "Couldn't read the Razorpay connection.",
      connectionError.message,
    );
  }
  if (!connection) {
    throw new RazorpayError("Razorpay isn't connected for this restaurant.");
  }

  let keySecret: string;
  try {
    keySecret = decryptToken(
      connection.key_secret_enc,
      parseTokenKey(process.env.POS_TOKEN_ENCRYPTION_KEY),
    );
  } catch (e) {
    throw new RazorpayError(
      "Couldn't read the Razorpay connection.",
      e instanceof Error ? e.message : undefined,
    );
  }

  return {
    restaurantId: payment.restaurant_id,
    restaurantName: restaurant?.name ?? "the restaurant",
    keyId: connection.key_id,
    keySecret,
    existingCheckoutUrl: payment.razorpay_checkout_url ?? null,
    totalAmount: payment.total_amount,
    currency: payment.currency,
  };
}

/**
 * The webhook secret for this restaurant's Razorpay account,
 * decrypted, or null when the restaurant has no connection. The
 * webhook route needs it before it can verify anything: unlike
 * Stripe's and Square's platform keys, the secret is per-restaurant,
 * so the URL carries the restaurant id and the secret is looked up
 * first (identifying the account is not trusting the caller — nothing
 * is acted on until the signature checks out).
 */
export async function razorpayWebhookSecret(
  restaurantId: string,
): Promise<string | null> {
  const { data, error } = await adminClient()
    .from("restaurant_razorpay_connections")
    .select("webhook_secret_enc")
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (error) {
    throw new RazorpayError(
      "Couldn't read the Razorpay connection.",
      error.message,
    );
  }
  if (!data) return null;
  try {
    return decryptToken(
      data.webhook_secret_enc,
      parseTokenKey(process.env.POS_TOKEN_ENCRYPTION_KEY),
    );
  } catch (e) {
    throw new RazorpayError(
      "Couldn't read the Razorpay connection.",
      e instanceof Error ? e.message : undefined,
    );
  }
}

/**
 * Creates a Payment Link on the restaurant's Razorpay account and
 * returns its id (settlement keys on it) and the hosted URL to send
 * the diner to.
 */
export async function createPaymentLink(
  context: RazorpayPaymentContext,
  request: RazorpayPaymentLinkRequest,
): Promise<{ id: string; url: string }> {
  let response: Response;
  try {
    response = await fetch(`${RAZORPAY_API_BASE}/payment_links`, {
      method: "POST",
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${context.keyId}:${context.keySecret}`,
        ).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: JSON.stringify(request),
    });
  } catch (e) {
    throw new RazorpayError(
      "Couldn't reach Razorpay. Please try again.",
      e instanceof Error ? e.message : undefined,
    );
  }

  const body: unknown = await response.json().catch(() => null);
  if (!response.ok) {
    const description = (body as { error?: { description?: unknown } } | null)
      ?.error?.description;
    throw new RazorpayError(
      "Couldn't reach Razorpay. Please try again.",
      typeof description === "string" ? description : `HTTP ${response.status}`,
    );
  }
  return parsePaymentLinkResponse(body);
}
