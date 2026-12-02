"use client";

import { useState, useTransition } from "react";
import { Sparkles, Star } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Textarea } from "@/components/ui/textarea";
import type { RecoveryActionResult } from "@/lib/automations/review-actions";
import type { RecoveryAlert } from "@/lib/automations/review-queries";
import { APOLOGY_MAX } from "@/lib/automations/review-core";

/**
 * One unhappy-guest alert on the Automations hub (Growth Suite A3): the
 * guest's rating and words, a drafted apology the owner edits in place,
 * and the three things they can do about it. Nothing reaches the guest
 * except by the Send button, and the server re-checks everything it
 * does (src/lib/automations/review-actions.ts).
 */
export function RecoveryAlertCard({
  alert,
  emailConfigured,
  send,
  redraft,
  dismiss,
}: {
  alert: RecoveryAlert;
  emailConfigured: boolean;
  send: (alertId: string, message: string) => Promise<RecoveryActionResult>;
  redraft: (alertId: string) => Promise<RecoveryActionResult>;
  dismiss: (alertId: string) => Promise<RecoveryActionResult>;
}) {
  const [text, setText] = useState(alert.draft ?? "");
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<null | "sent" | "dismissed">(null);
  const [pending, start] = useTransition();
  const open = alert.status === "open" && done === null;
  const canEmail = emailConfigured && alert.guestEmail !== null;

  function run(
    action: () => Promise<RecoveryActionResult>,
    onOk: (result: RecoveryActionResult) => void,
  ) {
    setError(null);
    start(async () => {
      const result = await action();
      if (result.ok) onOk(result);
      else setError(result.error ?? "That didn't work. Please try again.");
    });
  }

  const when = new Date(alert.createdAt).toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  return (
    <article
      id={`alert-${alert.id}`}
      className="flex scroll-mt-24 flex-col gap-3 rounded-lg border p-4"
      aria-labelledby={`alert-${alert.id}-heading`}
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h4 id={`alert-${alert.id}-heading`} className="font-medium">
          {alert.guestName}
          {alert.orderNumber !== null && (
            <span className="text-muted-foreground font-normal">
              {" "}
              · order #{alert.orderNumber}
            </span>
          )}
        </h4>
        <span className="type-caption text-muted-foreground">{when}</span>
      </div>

      <p
        className="flex items-center gap-1"
        aria-label={`Rated ${alert.rating} of 5`}
      >
        {[1, 2, 3, 4, 5].map((n) => (
          <Star
            key={n}
            aria-hidden="true"
            className={
              n <= alert.rating
                ? "fill-current text-amber-500"
                : "text-muted-foreground size-4"
            }
            size={16}
          />
        ))}
      </p>

      <p className="type-body-sm">
        {alert.comment ? (
          <q className="italic">{alert.comment}</q>
        ) : (
          <span className="text-muted-foreground">No comment left.</span>
        )}
      </p>

      {!open ? (
        <p className="type-body-sm text-muted-foreground" role="status">
          {done === "sent" || alert.status === "apology_sent"
            ? "Apology sent."
            : alert.reviewHeld
              ? "Released — their review email goes out with the next sweep, like any guest's."
              : "Dismissed."}
        </p>
      ) : (
        <>
          <div className="flex flex-col gap-1.5">
            <label
              htmlFor={`alert-${alert.id}-text`}
              className="text-sm font-medium"
            >
              Your apology{" "}
              <span className="text-muted-foreground font-normal">
                ({alert.draftSource === "ai" ? "AI draft" : "draft"} — edit
                freely)
              </span>
            </label>
            <Textarea
              id={`alert-${alert.id}-text`}
              value={text}
              onChange={(event) => setText(event.target.value)}
              maxLength={APOLOGY_MAX}
              rows={5}
              disabled={pending}
            />
            <p className="type-caption text-muted-foreground">
              Sent as &ldquo;Hi {alert.guestName.split(/\s+/)[0]}, …&rdquo; from
              your restaurant&apos;s team.{" "}
              {alert.reviewHeld ? (
                <>
                  Their Google review email is held until you send this or
                  release it
                  {alert.holdUntil
                    ? ` (it goes out on its own after ${new Date(
                        alert.holdUntil,
                      ).toLocaleString("en-US", {
                        month: "short",
                        day: "numeric",
                        hour: "numeric",
                        minute: "2-digit",
                      })})`
                    : ""}
                  ; if it&apos;s still waiting, it&apos;s added to the end of
                  your email, the same words every guest gets.
                </>
              ) : (
                <>
                  They rated the visit after its review email had already been
                  decided, so nothing is on hold and no review link is added.
                </>
              )}
            </p>
          </div>

          {!canEmail && (
            <p className="type-body-sm text-muted-foreground">
              {emailConfigured
                ? "This guest has no email address on file, so the apology can't be emailed."
                : "Email isn't set up on this server (RESEND_API_KEY), so the apology can't be sent yet."}
            </p>
          )}

          <div className="flex flex-wrap gap-2">
            <Button
              type="button"
              disabled={pending || !canEmail || text.trim() === ""}
              onClick={() =>
                run(
                  () => send(alert.id, text),
                  () => setDone("sent"),
                )
              }
            >
              {pending ? "Working…" : "Send apology"}
            </Button>
            <Button
              type="button"
              variant="outline"
              disabled={pending || alert.draftCount >= 5}
              onClick={() =>
                run(
                  () => redraft(alert.id),
                  (result) => {
                    if (result.draft) setText(result.draft);
                  },
                )
              }
            >
              <Sparkles className="size-4" aria-hidden="true" />
              Redraft with AI
            </Button>
            <Button
              type="button"
              variant="ghost"
              disabled={pending}
              onClick={() =>
                run(
                  () => dismiss(alert.id),
                  () => setDone("dismissed"),
                )
              }
            >
              {alert.reviewHeld
                ? "Release review email, no apology"
                : "Dismiss"}
            </Button>
          </div>
        </>
      )}

      {error && (
        <p role="alert" className="text-destructive text-sm">
          {error}
        </p>
      )}
    </article>
  );
}
