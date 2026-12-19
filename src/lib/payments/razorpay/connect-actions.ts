"use server";

import { revalidatePath } from "next/cache";
import { authorizeRestaurantAction } from "@/lib/restaurants/authorize";
import { encryptToken, parseTokenKey } from "@/lib/pos/token-crypto";
import { reportError } from "@/lib/observability/report";
import type { PaymentActionState } from "../actions";
import {
  RazorpayError,
  probeRazorpayKeys,
  razorpayCredentialsFor,
} from "./api";
import { classifyProbeError, isRazorpayKeyId } from "./connect-core";

/**
 * Connect / disconnect / recheck for a restaurant's own Razorpay
 * account. The keys are verified against Razorpay BEFORE anything is
 * stored — a panel that saved untested keys would report "connected"
 * for an account that can never take a payment. Secrets are encrypted
 * with the app token envelope (the pos_credentials rule) and stored
 * through link_restaurant_razorpay_account, which re-checks the
 * caller's role; nothing here ever reads a secret back.
 */

const MANAGERS = ["owner", "manager"] as const;

function formString(formData: FormData, name: string): string {
  const value = formData.get(name);
  return typeof value === "string" ? value.trim() : "";
}

export async function connectRazorpay(
  restaurantId: string,
  _prevState: PaymentActionState,
  formData: FormData,
): Promise<PaymentActionState> {
  const auth = await authorizeRestaurantAction(restaurantId, [...MANAGERS]);
  if (!auth.ok) return { error: auth.error };
  const { supabase } = auth.context;

  const keyId = formString(formData, "keyId");
  const keySecret = formString(formData, "keySecret");
  const webhookSecret = formString(formData, "webhookSecret");

  if (!isRazorpayKeyId(keyId)) {
    return {
      error:
        "That doesn't look like a Razorpay Key Id — it starts with rzp_live_ or rzp_test_.",
    };
  }
  if (!keySecret || !webhookSecret) {
    return {
      error: "Enter both the Key Secret and the Webhook Secret.",
    };
  }

  try {
    await probeRazorpayKeys({ keyId, keySecret });
  } catch (e) {
    const probe = classifyProbeError(
      e instanceof RazorpayError
        ? e
        : { message: e instanceof Error ? e.message : undefined },
    );
    if (probe === "auth_failed") {
      return {
        error:
          "Razorpay rejected those keys. Check the Key Id and Key Secret in Razorpay (Settings → API Keys) and try again.",
      };
    }
    return {
      error:
        "Couldn't reach Razorpay to verify the keys just now. Nothing was saved — try again in a moment.",
    };
  }

  let keySecretEnc: string;
  let webhookSecretEnc: string;
  try {
    const key = parseTokenKey(process.env.POS_TOKEN_ENCRYPTION_KEY);
    keySecretEnc = encryptToken(keySecret, key);
    webhookSecretEnc = encryptToken(webhookSecret, key);
  } catch (e) {
    reportError(e, {
      scope: "payments.razorpay.connect.encrypt",
      extra: { restaurantId },
    });
    return {
      error:
        "Payments aren't fully configured on this deployment yet, so the keys can't be stored safely.",
    };
  }

  const { error } = await supabase.rpc("link_restaurant_razorpay_account", {
    p_restaurant_id: restaurantId,
    p_key_id: keyId,
    p_key_secret_enc: keySecretEnc,
    p_webhook_secret_enc: webhookSecretEnc,
  });
  if (error) {
    reportError(error, {
      scope: "payments.razorpay.connect.link",
      extra: { restaurantId },
    });
    if (error.message.includes("PAYMENT_ACCOUNT_FORBIDDEN")) {
      return {
        error: "Only an owner or manager can manage payment settings.",
      };
    }
    if (error.message.includes("PAYMENT_ACCOUNT_INVALID_ID")) {
      return {
        error:
          "That doesn't look like a Razorpay Key Id — it starts with rzp_live_ or rzp_test_.",
      };
    }
    return { error: "Couldn't save the connection. Please try again." };
  }

  revalidatePath("/dashboard/payments");
  return {};
}

export async function disconnectRazorpay(
  restaurantId: string,
  _prevState: PaymentActionState,
  _formData: FormData,
): Promise<PaymentActionState> {
  const auth = await authorizeRestaurantAction(restaurantId, [...MANAGERS]);
  if (!auth.ok) return { error: auth.error };

  const { error } = await auth.context.supabase.rpc(
    "unlink_restaurant_razorpay_account",
    { p_restaurant_id: restaurantId },
  );
  if (error) {
    reportError(error, {
      scope: "payments.razorpay.disconnect",
      extra: { restaurantId },
    });
    return { error: "Couldn't disconnect Razorpay. Please try again." };
  }

  revalidatePath("/dashboard/payments");
  return {};
}

/** Re-runs the key probe on demand, so an owner who just fixed something in Razorpay doesn't have to guess whether it took. */
export async function recheckRazorpay(
  restaurantId: string,
  _prevState: PaymentActionState,
  _formData: FormData,
): Promise<PaymentActionState> {
  const auth = await authorizeRestaurantAction(restaurantId, [...MANAGERS]);
  if (!auth.ok) return { error: auth.error };

  try {
    const creds = await razorpayCredentialsFor(restaurantId);
    await probeRazorpayKeys(creds);
  } catch (e) {
    const probe = classifyProbeError(
      e instanceof RazorpayError
        ? e
        : { message: e instanceof Error ? e.message : undefined },
    );
    if (probe === "auth_failed") {
      reportError(e, {
        scope: "payments.razorpay.recheck",
        extra: { restaurantId },
      });
      return {
        error:
          "Razorpay rejected the stored keys. Update them below, or disconnect and reconnect.",
      };
    }
    return {
      error:
        "Couldn't reach Razorpay just now, so the check couldn't run. The stored keys are unchanged.",
    };
  }

  revalidatePath("/dashboard/payments");
  return {};
}
