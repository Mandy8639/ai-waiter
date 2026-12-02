/**
 * The AI waiter watchdog's rules, with no network and no database
 * (20261206090000_ai_waiter_watchdog.sql; unit-tested in
 * tests/unit/ai-watchdog-core.test.ts).
 *
 * Which waiter turns the owner should hear about. Not every unusual turn
 * is the waiter's fault: a diner sending too many messages (rate_limited)
 * or asking for something it must refuse (refused) is the waiter working
 * as designed, so neither is an incident. Everything that left a diner
 * with a fallback instead of an answer is, and so is a reply that took
 * long enough for a diner to give up on it.
 */

export type IncidentKind =
  | "provider_error"
  | "slow_reply"
  | "guard_fallback"
  | "tool_limit"
  | "no_answer";

/** Past this, a reply that did arrive still counts as a problem: most diners have stopped waiting. */
export const SLOW_REPLY_MS = 20_000;

export interface TurnSummary {
  outcome: string;
  latencyMs: number;
  /** The reply was the "didn't catch that" fallback: the model returned nothing usable. */
  noAnswer?: boolean;
}

export function incidentFor(turn: TurnSummary): IncidentKind | null {
  switch (turn.outcome) {
    case "provider_error":
      return "provider_error";
    case "tool_limit_exceeded":
      return "tool_limit";
    case "menu_fact_guard_exhausted":
    case "cart_state_guard_exhausted":
    case "menu_claim_guard_exhausted":
    case "allergen_source_guard_exhausted":
      return "guard_fallback";
    case "ok":
      if (turn.noAnswer) return "no_answer";
      return turn.latencyMs >= SLOW_REPLY_MS ? "slow_reply" : null;
    default:
      // rate_limited, refused, unconfigured: the waiter doing its job, or
      // switched off on purpose — not something to alarm an owner with.
      return null;
  }
}

export const INCIDENT_LABELS: Record<IncidentKind, string> = {
  provider_error: "Couldn't reach the AI model",
  slow_reply: "Answered, but very slowly",
  guard_fallback: "Answer withheld by a safety check",
  tool_limit: "Gave up after too many lookups",
  no_answer: "Model returned no answer",
};

export interface IncidentRow {
  kind: IncidentKind;
  createdAt: string;
}

/**
 * The overview's verdict on the last hours: quiet, or how many turns had
 * trouble and whether the model itself is failing (the case where the
 * owner should tell staff to take orders by hand).
 */
export function summarizeIncidents(
  rows: IncidentRow[],
  now: Date = new Date(),
): {
  total: number;
  lastHour: number;
  providerErrorsLastHour: number;
  byKind: Partial<Record<IncidentKind, number>>;
  waiterDown: boolean;
} {
  const hourAgo = now.getTime() - 3_600_000;
  const byKind: Partial<Record<IncidentKind, number>> = {};
  let lastHour = 0;
  let providerErrorsLastHour = 0;
  for (const row of rows) {
    byKind[row.kind] = (byKind[row.kind] ?? 0) + 1;
    if (new Date(row.createdAt).getTime() >= hourAgo) {
      lastHour += 1;
      if (row.kind === "provider_error") providerErrorsLastHour += 1;
    }
  }
  return {
    total: rows.length,
    lastHour,
    providerErrorsLastHour,
    byKind,
    // Three failed model calls in an hour is a waiter that isn't
    // answering, not a blip.
    waiterDown: providerErrorsLastHour >= 3,
  };
}

/** What a diner sees when the waiter can't answer: a person, not an apology loop. */
export const ASK_YOUR_SERVER_TEXT =
  "Our AI waiter can't answer right now. A member of staff can help — tap “Call a waiter” below, or keep browsing the menu and order as usual.";
