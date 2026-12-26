"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { usePathname } from "next/navigation";
import { Gift, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/dashboard/native-select";
import { submitGuestCapture } from "@/lib/guests/capture-actions";
import { rewardExpiryLabel } from "@/lib/guests/reward-core";

interface CaptureReward {
  code: string;
  expiresAt: string;
  rewardLabel: string;
  emailed: boolean;
}

const DISMISS_KEY = "tableside-guest-capture-dismissed";
const DISMISS_EVENT = "tableside-guest-capture-dismissed-changed";

/**
 * "Dismissed for the rest of this browser session", read the way React
 * prescribes for an external store: the server renders the card hidden
 * (there is no session storage there), and the first client snapshot
 * takes over without a flash of a card the guest already waved away.
 */
function subscribeDismissed(callback: () => void) {
  window.addEventListener(DISMISS_EVENT, callback);
  return () => window.removeEventListener(DISMISS_EVENT, callback);
}

function dismissedSnapshot(): boolean {
  try {
    return window.sessionStorage.getItem(DISMISS_KEY) === "1";
  } catch {
    return false;
  }
}

function dismissedServerSnapshot(): boolean {
  return true;
}

const MONTHS = [
  "January",
  "February",
  "March",
  "April",
  "May",
  "June",
  "July",
  "August",
  "September",
  "October",
  "November",
  "December",
];

/**
 * Growth Suite A1: "a free appetizer on your next visit" in exchange for
 * the details the restaurant needs to invite the guest back.
 *
 * Optional in every direction a card can be: it's one line until the
 * guest taps it (open by default, its six fields stood between a hungry
 * guest and the first dish on a phone), it is dismissible in one tap, dismissing it is remembered for the rest of this browser session,
 * and the server only renders it for a seated guest who hasn't already
 * captured during this sitting. Nothing about ordering waits on it.
 *
 * Consent is two separate, unticked boxes — one for texts, one for
 * email — because agreeing to one was never agreeing to the other.
 */
export function GuestCaptureCard() {
  const dismissedFromStore = useSyncExternalStore(
    subscribeDismissed,
    dismissedSnapshot,
    dismissedServerSnapshot,
  );
  const [dismissed, setDismissed] = useState(false);
  const hidden = dismissed || dismissedFromStore;
  const [open, setOpen] = useState(false);
  const [done, setDone] = useState(false);
  const [reward, setReward] = useState<CaptureReward | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const pathname = usePathname();
  const restaurantSlug = pathname?.split("/")[2] ?? undefined;

  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [email, setEmail] = useState("");
  const [birthdayMonth, setBirthdayMonth] = useState("");
  const [birthdayDay, setBirthdayDay] = useState("");
  const [smsConsent, setSmsConsent] = useState(false);
  const [emailConsent, setEmailConsent] = useState(false);

  function dismiss() {
    try {
      window.sessionStorage.setItem(DISMISS_KEY, "1");
      window.dispatchEvent(new Event(DISMISS_EVENT));
    } catch {
      // No storage (a private window): dismissing still works for this
      // render, and the server-side "captured" check covers the rest.
    }
    setDismissed(true);
  }

  function submit(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    start(async () => {
      const result = await submitGuestCapture({
        name,
        phone,
        email,
        birthdayMonth,
        birthdayDay,
        smsConsent,
        emailConsent,
        restaurantSlug,
      });
      if (!result.ok) {
        setError(result.error ?? "Couldn't save that. Please try again.");
        return;
      }
      setReward(result.reward ?? null);
      setDone(true);
    });
  }

  if (hidden) return null;

  if (done) {
    return (
      <section
        aria-labelledby="guest-capture-done-heading"
        className="border-success/30 bg-success/5 flex flex-col gap-1.5 rounded-2xl border p-4 sm:p-5"
      >
        <h2 id="guest-capture-done-heading" className="type-dish">
          You&apos;re in — see you next time
        </h2>
        {reward ? (
          <>
            <p className="type-body-sm text-muted-foreground">
              Your {reward.rewardLabel.toLowerCase()} is ready for your next
              visit. Show this code when you order, or enter it in your cart:
            </p>
            <p className="text-2xl font-bold tracking-[0.2em]">{reward.code}</p>
            <p className="type-body-sm text-muted-foreground">
              It works once, until {rewardExpiryLabel(reward.expiresAt)}.
              {reward.emailed
                ? " We've emailed you a copy too."
                : " Take a screenshot so you don't lose it."}
            </p>
          </>
        ) : (
          <p className="type-body-sm text-muted-foreground">
            Your free appetizer is saved against your phone number. Mention it
            when you&apos;re seated on your next visit.
          </p>
        )}
      </section>
    );
  }

  if (!open) {
    return (
      <section
        aria-label="Offer"
        className="bg-card shadow-card flex items-center gap-1 rounded-2xl border pr-2"
      >
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-expanded={false}
          className="focus-visible:ring-ring/50 flex min-h-14 flex-1 items-center gap-3 rounded-2xl px-4 py-2.5 text-left focus-visible:ring-3 focus-visible:outline-none"
        >
          <Gift className="text-primary size-5 shrink-0" aria-hidden="true" />
          <span className="type-body-sm flex-1 font-medium">
            A free appetizer on your next visit
          </span>
          <span className="type-label text-primary shrink-0">Get it</span>
        </button>
        <button
          type="button"
          onClick={dismiss}
          aria-label="No thanks"
          className="text-muted-foreground hover:text-foreground flex size-11 shrink-0 items-center justify-center rounded-full transition-colors"
        >
          <X className="size-4" aria-hidden="true" />
        </button>
      </section>
    );
  }

  return (
    <section
      aria-labelledby="guest-capture-heading"
      className="bg-card shadow-card relative flex flex-col gap-3.5 rounded-2xl border p-4 sm:p-5"
    >
      <button
        type="button"
        onClick={dismiss}
        aria-label="No thanks"
        className="text-muted-foreground hover:text-foreground absolute top-3 right-3 flex size-8 items-center justify-center rounded-full transition-colors"
      >
        <X className="size-4" aria-hidden="true" />
      </button>

      <div className="flex items-start gap-3">
        <span
          aria-hidden="true"
          className="bg-primary/10 text-primary flex size-10 shrink-0 items-center justify-center rounded-full"
        >
          <Gift className="size-5" />
        </span>
        <div className="flex flex-col gap-0.5 pr-6">
          <h2 id="guest-capture-heading" className="type-dish">
            A free appetizer on your next visit
          </h2>
          <p className="type-body-sm text-muted-foreground">
            Leave your details and we&apos;ll save the offer against your phone
            number. No account, nothing to install.
          </p>
        </div>
      </div>

      <form onSubmit={submit} className="flex flex-col gap-3" noValidate>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="guest-capture-name" className="text-sm font-medium">
            Your name
          </label>
          <Input
            id="guest-capture-name"
            value={name}
            onChange={(e) => setName(e.target.value)}
            autoComplete="name"
            // They just asked for this form, and the button they tapped
            // is gone: focus goes where it leads.
            autoFocus
            maxLength={100}
            disabled={pending}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="guest-capture-phone" className="text-sm font-medium">
            Phone number
          </label>
          <Input
            id="guest-capture-phone"
            type="tel"
            value={phone}
            onChange={(e) => setPhone(e.target.value)}
            autoComplete="tel"
            placeholder="(555) 123-4567"
            disabled={pending}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <label htmlFor="guest-capture-email" className="text-sm font-medium">
            Email <span className="text-muted-foreground">(optional)</span>
          </label>
          <Input
            id="guest-capture-email"
            type="email"
            value={email}
            onChange={(e) => setEmail(e.target.value)}
            autoComplete="email"
            disabled={pending}
          />
        </div>

        <div className="flex flex-col gap-1.5">
          <span className="text-sm font-medium">
            Birthday{" "}
            <span className="text-muted-foreground">
              (optional — for a birthday treat)
            </span>
          </span>
          <div className="flex gap-2">
            <NativeSelect
              aria-label="Birthday month"
              value={birthdayMonth}
              onChange={(e) => setBirthdayMonth(e.target.value)}
              disabled={pending}
            >
              <option value="">Month</option>
              {MONTHS.map((label, index) => (
                <option key={label} value={String(index + 1)}>
                  {label}
                </option>
              ))}
            </NativeSelect>
            <NativeSelect
              aria-label="Birthday day"
              value={birthdayDay}
              onChange={(e) => setBirthdayDay(e.target.value)}
              disabled={pending}
            >
              <option value="">Day</option>
              {Array.from({ length: 31 }, (_, i) => String(i + 1)).map(
                (day) => (
                  <option key={day} value={day}>
                    {day}
                  </option>
                ),
              )}
            </NativeSelect>
          </div>
        </div>

        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox
            checked={smsConsent}
            onCheckedChange={(checked) => setSmsConsent(checked === true)}
            disabled={pending}
            className="mt-0.5"
          />
          <span>
            Text me offers and my free-appetizer reminder. Message and data
            rates may apply; reply STOP to end.
          </span>
        </label>

        <label className="flex items-start gap-2.5 text-sm">
          <Checkbox
            checked={emailConsent}
            onCheckedChange={(checked) => setEmailConsent(checked === true)}
            disabled={pending}
            className="mt-0.5"
          />
          <span>Email me offers and my free-appetizer reminder.</span>
        </label>

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        <div className="flex items-center gap-2">
          <Button type="submit" disabled={pending}>
            {pending ? "Saving…" : "Save my appetizer"}
          </Button>
          <Button
            type="button"
            variant="ghost"
            onClick={dismiss}
            disabled={pending}
          >
            No thanks
          </Button>
        </div>
      </form>
    </section>
  );
}
