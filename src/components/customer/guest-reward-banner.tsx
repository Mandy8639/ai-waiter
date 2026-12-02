import { Trophy } from "lucide-react";
import { getDinerRewardState } from "@/lib/guests/reward-queries";
import { rewardExpiryLabel } from "@/lib/guests/reward-core";

/**
 * The returning guest's standing, on the menu (Growth Suite A2): their
 * points, and the welcome code still waiting for them if they haven't
 * used it. Renders nothing for anyone the restaurant doesn't know —
 * guest_reward_state() only answers for a captured guest at this
 * restaurant, so there is nothing here to leak to a stranger.
 */
export async function GuestRewardBanner() {
  const state = await getDinerRewardState();
  if (!state || (state.points <= 0 && !state.code)) return null;

  return (
    <section
      aria-label="Your rewards"
      className="border-primary/25 bg-primary/5 flex items-start gap-3 rounded-2xl border p-4 sm:p-5"
    >
      <span
        aria-hidden="true"
        className="bg-primary/10 text-primary flex size-9 shrink-0 items-center justify-center rounded-full"
      >
        <Trophy className="size-4" />
      </span>
      <div className="flex flex-col gap-0.5">
        {state.code && (
          <p className="type-body-sm">
            Your {state.codeRewardLabel?.toLowerCase() ?? "welcome reward"} is
            waiting:{" "}
            <span className="font-bold tracking-wider">{state.code}</span>
            {state.codeExpiresAt &&
              ` — use it by ${rewardExpiryLabel(state.codeExpiresAt)}`}
            . Enter it in your cart when you order.
          </p>
        )}
        {state.points > 0 && (
          <p className="type-body-sm text-muted-foreground">
            You have {state.points} {state.points === 1 ? "point" : "points"}{" "}
            here.
          </p>
        )}
      </div>
    </section>
  );
}
