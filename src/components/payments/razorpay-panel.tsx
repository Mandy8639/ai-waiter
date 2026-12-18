"use client";

import { useActionState, useState } from "react";
import { Alert, AlertDescription } from "@/components/ui/alert";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import type { PaymentActionState } from "@/lib/payments/actions";
import {
  RAZORPAY_WEBHOOK_EVENTS,
  type RazorpayPanelStatus,
} from "@/lib/payments/razorpay/connect-core";

const initialState: PaymentActionState = {};

type Action = (
  prevState: PaymentActionState,
  formData: FormData,
) => Promise<PaymentActionState>;

/**
 * Connect panel for a restaurant's own Razorpay account (India).
 * Mirrors ConnectAccountPanel's shape: server actions bound by the
 * page, state read fresh on every load — including a live probe of
 * the stored keys, so "connected" here means Razorpay accepted the
 * keys just now, not that a row exists.
 */
export function RazorpayPanel({
  status,
  webhookUrl,
  connectAction,
  disconnectAction,
  recheckAction,
}: {
  status: RazorpayPanelStatus;
  webhookUrl: string;
  connectAction: Action;
  disconnectAction: Action;
  recheckAction: Action;
}) {
  const [connectState, connect, connecting] = useActionState(
    connectAction,
    initialState,
  );
  const [disconnectState, disconnect, disconnecting] = useActionState(
    disconnectAction,
    initialState,
  );
  const [recheckState, recheck, rechecking] = useActionState(
    recheckAction,
    initialState,
  );
  const [showUpdateForm, setShowUpdateForm] = useState(false);
  const [confirmingDisconnect, setConfirmingDisconnect] = useState(false);

  const error =
    connectState.error ?? disconnectState.error ?? recheckState.error;

  return (
    <div className="flex flex-col gap-4">
      {error && (
        <Alert variant="destructive">
          <AlertDescription>{error}</AlertDescription>
        </Alert>
      )}

      {status.kind === "not_connected" && (
        <>
          <p className="text-muted-foreground text-sm">
            Guests pay by UPI (PhonePe, Google Pay, Paytm), card or netbanking
            through your own Razorpay account. The money settles straight to
            your bank — Tableside never holds it, and adds no fee of its own on
            Razorpay payments. Razorpay&apos;s own charges (about 2% + GST)
            apply.
          </p>
          <SetupSteps webhookUrl={webhookUrl} />
          <KeysForm
            action={connect}
            pending={connecting}
            submitLabel="Connect Razorpay"
          />
        </>
      )}

      {status.kind !== "not_connected" && (
        <>
          <div className="flex flex-wrap items-center gap-2">
            {status.kind === "connected" ? (
              <Badge variant="secondary">Can take UPI payments</Badge>
            ) : (
              <Badge variant="destructive">Needs attention</Badge>
            )}
            <Badge variant="outline">
              {status.connection.keyMode === "test" ? "Test mode" : "Live mode"}
            </Badge>
          </div>

          {status.connection.keyMode === "test" && (
            <Alert>
              <AlertDescription>
                These are test keys: the checkout works, but no real money
                moves. Connect with live keys (rzp_live_…) before taking real
                orders.
              </AlertDescription>
            </Alert>
          )}

          {status.kind === "needs_attention" && (
            <Alert variant="destructive">
              <AlertDescription>
                Razorpay rejected the stored keys, so guests can&apos;t pay by
                UPI right now. If you rotated or revoked the keys in Razorpay,
                enter the current ones below.
              </AlertDescription>
            </Alert>
          )}

          {status.kind === "connected" && status.probe === "unreachable" && (
            <p className="text-muted-foreground text-sm">
              The connection check couldn&apos;t reach Razorpay just now, so
              this is showing the last known state.
            </p>
          )}

          <p className="text-sm">
            Key Id{" "}
            <span className="font-mono text-[13px]">
              {status.connection.keyId}
            </span>{" "}
            <span className="text-muted-foreground">
              · connected{" "}
              {new Date(status.connection.connectedAt).toLocaleDateString(
                "en-IN",
                { day: "numeric", month: "long", year: "numeric" },
              )}
            </span>
          </p>

          <SetupSteps webhookUrl={webhookUrl} connected />

          <div className="flex flex-wrap gap-2">
            <form action={recheck}>
              <Button type="submit" variant="outline" disabled={rechecking}>
                {rechecking ? "Checking…" : "Recheck connection"}
              </Button>
            </form>
            <Button
              type="button"
              variant="outline"
              onClick={() => setShowUpdateForm((v) => !v)}
            >
              {showUpdateForm ? "Keep current keys" : "Update keys"}
            </Button>
            {confirmingDisconnect ? (
              <form action={disconnect} className="flex gap-2">
                <Button
                  type="submit"
                  variant="destructive"
                  disabled={disconnecting}
                >
                  {disconnecting ? "Disconnecting…" : "Confirm disconnect"}
                </Button>
                <Button
                  type="button"
                  variant="ghost"
                  onClick={() => setConfirmingDisconnect(false)}
                >
                  Cancel
                </Button>
              </form>
            ) : (
              <Button
                type="button"
                variant="ghost"
                onClick={() => setConfirmingDisconnect(true)}
              >
                Disconnect
              </Button>
            )}
          </div>

          {(showUpdateForm || status.kind === "needs_attention") && (
            <KeysForm
              action={connect}
              pending={connecting}
              submitLabel="Save new keys"
            />
          )}
        </>
      )}
    </div>
  );
}

/**
 * The Razorpay-side setup, listed the same way before and after
 * connecting: the webhook is registered in Razorpay's dashboard by
 * the restaurant, with a secret of their choosing that they then
 * enter here — Tableside can't create it for them, and a panel that
 * hid that would read as connected while no payment could ever
 * settle.
 */
function SetupSteps({
  webhookUrl,
  connected = false,
}: {
  webhookUrl: string;
  connected?: boolean;
}) {
  return (
    <div className="flex flex-col gap-2 text-sm">
      <p className="font-medium">
        {connected ? "In Razorpay, keep this set up:" : "First, in Razorpay:"}
      </p>
      <ol className="text-muted-foreground list-decimal space-y-2 pl-5">
        <li>
          <span className="text-foreground font-medium">Webhook.</span> In
          Settings → Webhooks, add this URL and set a Webhook Secret (you choose
          it — enter the same secret in the form here):
          <span className="bg-muted mt-1 block rounded px-2 py-1 font-mono text-[13px] break-all">
            {webhookUrl}
          </span>
          Enable exactly these events: {RAZORPAY_WEBHOOK_EVENTS.join(", ")}.
          Without the webhook, payments can be taken but never reach the kitchen
          as Paid.
        </li>
        <li>
          <span className="text-foreground font-medium">Auto-capture.</span> In
          Settings → Payment capture, choose automatic capture. A payment left
          authorised but never captured expires and refunds itself — the order
          never shows as Paid.
        </li>
        <li>
          <span className="text-foreground font-medium">Activation.</span>{" "}
          Razorpay holds settlements until your KYC is complete in their
          dashboard.
        </li>
      </ol>
    </div>
  );
}

function KeysForm({
  action,
  pending,
  submitLabel,
}: {
  action: (formData: FormData) => void;
  pending: boolean;
  submitLabel: string;
}) {
  return (
    <form action={action} className="flex flex-col gap-3">
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="razorpay-key-id">Key Id</Label>
        <Input
          id="razorpay-key-id"
          name="keyId"
          placeholder="rzp_live_…"
          autoComplete="off"
          required
        />
        <p className="text-muted-foreground text-xs">
          Razorpay → Settings → API Keys. The Key Secret is shown only when a
          key is generated — generate a fresh key if you no longer have it.
        </p>
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="razorpay-key-secret">Key Secret</Label>
        <Input
          id="razorpay-key-secret"
          name="keySecret"
          type="password"
          autoComplete="off"
          required
        />
      </div>
      <div className="flex flex-col gap-1.5">
        <Label htmlFor="razorpay-webhook-secret">Webhook Secret</Label>
        <Input
          id="razorpay-webhook-secret"
          name="webhookSecret"
          type="password"
          autoComplete="off"
          required
        />
        <p className="text-muted-foreground text-xs">
          The same secret you set on the webhook in Razorpay (step 1 above).
        </p>
      </div>
      <div>
        <Button type="submit" disabled={pending}>
          {pending ? "Verifying keys…" : submitLabel}
        </Button>
      </div>
    </form>
  );
}
