"use client";

import { useState, useTransition } from "react";
import { useRouter } from "next/navigation";
import { Ticket, X } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { formatPrice } from "@/lib/format/price";
import type { CartReward } from "@/lib/cart/get-cart";
import { applyRewardCode, removeRewardCode } from "@/lib/guests/reward-actions";

/**
 * The welcome-reward half of the cart (Growth Suite A2): a code from a
 * previous visit, entered with the phone it was given to, takes its
 * dish off this order. Everything about whether the code is real is
 * decided in the database — this form only asks, and shows what the
 * server said. The discount shown is the cart's own pricing of the
 * same rule; submit_order() re-prices it for real when the order goes
 * in, so the number here can never be a promise the kitchen won't keep.
 */
export function RewardCodeForm({
  reward,
  points,
  currency,
}: {
  reward: CartReward | null;
  points: number;
  currency: string;
}) {
  const router = useRouter();
  const [code, setCode] = useState("");
  const [phone, setPhone] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function apply(event: React.FormEvent) {
    event.preventDefault();
    setError(null);
    start(async () => {
      const result = await applyRewardCode({ code, phone });
      if (!result.ok) {
        setError(result.error ?? "Couldn't apply that code.");
        return;
      }
      setCode("");
      setPhone("");
      router.refresh();
    });
  }

  function remove() {
    setError(null);
    start(async () => {
      await removeRewardCode();
      router.refresh();
    });
  }

  return (
    <div className="flex flex-col gap-3 border-t pt-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="type-label flex items-center gap-1.5">
          <Ticket className="size-4" aria-hidden="true" />
          Welcome reward
        </h2>
        {points > 0 && (
          <p className="type-body-sm text-muted-foreground">
            You have{" "}
            <span className="text-foreground font-semibold">{points}</span>{" "}
            {points === 1 ? "point" : "points"}
          </p>
        )}
      </div>

      {reward ? (
        <div className="flex items-start justify-between gap-3">
          <div className="flex flex-col gap-0.5">
            <p className="type-body-sm">
              <span className="font-semibold tracking-wider">
                {reward.code}
              </span>{" "}
              · {reward.rewardLabel}
            </p>
            <p className="type-body-sm text-muted-foreground">
              {reward.eligible
                ? `${formatPrice(reward.discount, currency)} comes off this order when you place it.`
                : "Add the dish it covers and it comes off this order."}
            </p>
          </div>
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={remove}
            disabled={pending}
            aria-label="Remove the welcome code"
          >
            <X className="size-4" aria-hidden="true" />
            Remove
          </Button>
        </div>
      ) : (
        <form onSubmit={apply} className="flex flex-col gap-2" noValidate>
          <div className="flex flex-col gap-2 sm:flex-row">
            <Input
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="Your 10-character code"
              aria-label="Welcome reward code"
              autoComplete="off"
              className="uppercase"
              disabled={pending}
            />
            <Input
              value={phone}
              onChange={(e) => setPhone(e.target.value)}
              placeholder="Phone it was given to"
              aria-label="Phone number the code was given to"
              type="tel"
              autoComplete="tel"
              disabled={pending}
            />
          </div>
          {error && (
            <p role="alert" className="text-destructive text-sm">
              {error}
            </p>
          )}
          <Button
            type="submit"
            variant="outline"
            disabled={pending || !code.trim() || !phone.trim()}
            className="self-start"
          >
            {pending ? "Checking…" : "Apply code"}
          </Button>
        </form>
      )}
    </div>
  );
}
