import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { createAdminClient } from "@/lib/supabase/admin";
import { decryptToken, parseTokenKey } from "@/lib/pos/token-crypto";
import {
  parsePaymentLinkResponse,
  type RazorpayPaymentLinkRequest,
} from "./checkout-core";
import {
  parseRazorpayRefund,
  parseRazorpayRefundList,
  type RazorpayRefund,
  type RazorpayRefundRequest,
} from "./refund-core";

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
  /** HTTP status when Razorpay answered and refused; undefined when it couldn't be reached at all. The connect panel's probe classifies on this (connect-core.ts). */
  readonly status?: number;
  constructor(message: string, detail?: string, status?: number) {
    super(message);
    this.name = "RazorpayError";
    this.detail = detail;
    this.status = status;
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

export interface RazorpayCredentials {
  keyId: string;
  keySecret: string;
}

/**
 * A restaurant's Razorpay keys, decrypted. Reads with the service key:
 * callers must already have established the caller may act for this
 * restaurant (a signed-in owner/manager flow, a started payment, or a
 * webhook that has verified its signature).
 */
export async function razorpayCredentialsFor(
  restaurantId: string,
): Promise<RazorpayCredentials> {
  const { data, error } = await adminClient()
    .from("restaurant_razorpay_connections")
    .select("key_id, key_secret_enc")
    .eq("restaurant_id", restaurantId)
    .maybeSingle();
  if (error) {
    throw new RazorpayError(
      "Couldn't read the Razorpay connection.",
      error.message,
    );
  }
  if (!data) {
    throw new RazorpayError("Razorpay isn't connected for this restaurant.");
  }
  try {
    return {
      keyId: data.key_id,
      keySecret: decryptToken(
        data.key_secret_enc,
        parseTokenKey(process.env.POS_TOKEN_ENCRYPTION_KEY),
      ),
    };
  } catch (e) {
    throw new RazorpayError(
      "Couldn't read the Razorpay connection.",
      e instanceof Error ? e.message : undefined,
    );
  }
}

/** One authenticated call to Razorpay's API, with its error shape flattened into RazorpayError. */
async function razorpayFetch(
  creds: RazorpayCredentials,
  path: string,
  init?: { method?: string; body?: unknown },
): Promise<unknown> {
  let response: Response;
  try {
    response = await fetch(`${RAZORPAY_API_BASE}${path}`, {
      method: init?.method ?? "GET",
      headers: {
        Authorization: `Basic ${Buffer.from(
          `${creds.keyId}:${creds.keySecret}`,
        ).toString("base64")}`,
        "Content-Type": "application/json",
      },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body),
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
      "Razorpay refused that request.",
      typeof description === "string" ? description : `HTTP ${response.status}`,
      response.status,
    );
  }
  return body;
}

/**
 * The connect panel's key check: one harmless authenticated read.
 * Resolves when Razorpay accepts the keys; throws a RazorpayError
 * carrying the HTTP status when it doesn't (401/403 = the keys
 * themselves), or one with no status when Razorpay can't be reached —
 * connect-core.ts classifies the difference.
 */
export async function probeRazorpayKeys(
  creds: RazorpayCredentials,
): Promise<void> {
  await razorpayFetch(creds, "/payment_links?count=1");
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

  const [creds, { data: restaurant }] = await Promise.all([
    razorpayCredentialsFor(payment.restaurant_id),
    admin
      .from("restaurants")
      .select("name")
      .eq("id", payment.restaurant_id)
      .maybeSingle(),
  ]);

  return {
    restaurantId: payment.restaurant_id,
    restaurantName: restaurant?.name ?? "the restaurant",
    keyId: creds.keyId,
    keySecret: creds.keySecret,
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
  const body = await razorpayFetch(context, "/payment_links", {
    method: "POST",
    body: request,
  });
  return parsePaymentLinkResponse(body);
}

export interface RazorpayPayment {
  id: string;
  amountMinorUnits: number;
  currency: string;
  status: string;
}

/** A payment as Razorpay sees it — the double-charge refund checks the amount here rather than trusting any local copy. */
export async function getRazorpayPayment(
  creds: RazorpayCredentials,
  paymentId: string,
): Promise<RazorpayPayment> {
  const body = (await razorpayFetch(
    creds,
    `/payments/${encodeURIComponent(paymentId)}`,
  )) as {
    id?: unknown;
    amount?: unknown;
    currency?: unknown;
    status?: unknown;
  } | null;
  if (
    !body ||
    typeof body.id !== "string" ||
    typeof body.amount !== "number" ||
    typeof body.currency !== "string" ||
    typeof body.status !== "string"
  ) {
    throw new RazorpayError("Razorpay returned an unreadable payment.");
  }
  return {
    id: body.id,
    amountMinorUnits: body.amount,
    currency: body.currency,
    status: body.status,
  };
}

/** Every refund Razorpay holds for a payment — the retry-safety check before creating another (refunds.ts). */
export async function listRefundsForPayment(
  creds: RazorpayCredentials,
  paymentId: string,
): Promise<RazorpayRefund[]> {
  const body = await razorpayFetch(
    creds,
    `/payments/${encodeURIComponent(paymentId)}/refunds?count=100`,
  );
  return parseRazorpayRefundList(body);
}

/** Creates a refund against a payment on the restaurant's account. Completion is async: the webhook settles the row. */
export async function createRazorpayRefund(
  creds: RazorpayCredentials,
  paymentId: string,
  request: RazorpayRefundRequest,
): Promise<RazorpayRefund> {
  const body = await razorpayFetch(
    creds,
    `/payments/${encodeURIComponent(paymentId)}/refund`,
    { method: "POST", body: request },
  );
  return parseRazorpayRefund(body);
}
