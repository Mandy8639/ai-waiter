/**
 * Sold-out dishes in the guest waiter's search results — the pure part.
 *
 * The bug this fixes: search_menu filtered to available dishes only, so a
 * dish the kitchen had marked sold out was indistinguishable from a dish
 * that doesn't exist. Asked for a sold-out Mango Kulfi, the waiter said
 * "there's no Mango Kulfi on the menu right now" — wrong, and measured
 * wrong: the sold-out-dish eval scenario failed every run. The staff
 * assistant's catalog already carries unavailable dishes with a backAt
 * (src/lib/staff-assistant/queries.ts); the guest waiter was the only
 * consumer that hid them.
 *
 * The shape: when a guest's text search names a dish that exists but is
 * unavailable, the tool returns it separately as a sold-out match — name,
 * plus when it's expected back when the kitchen set a time. It is never
 * in the orderable results, and the cart path still refuses it; this only
 * changes what the waiter can truthfully SAY.
 *
 * No `server-only` and no database here, per the extract-the-core
 * convention, so the phrase logic is unit-testable.
 */

export interface SoldOutMatch {
  name: string;
  /** "later today" / "tomorrow" / "on Mon, Dec 22" — null when the kitchen set no return time. */
  backAt: string | null;
}

/** Calendar-day parts of an instant in an IANA timezone. */
function localDay(
  instant: Date,
  timeZone: string,
): { year: number; month: number; day: number } {
  const parts = new Intl.DateTimeFormat("en-US", {
    timeZone,
    year: "numeric",
    month: "numeric",
    day: "numeric",
  }).formatToParts(instant);
  const get = (type: string) =>
    Number(parts.find((p) => p.type === type)?.value ?? NaN);
  return { year: get("year"), month: get("month"), day: get("day") };
}

/** Whole calendar days from `from`'s local day to `to`'s local day. */
function localDayDiff(from: Date, to: Date, timeZone: string): number {
  const a = localDay(from, timeZone);
  const b = localDay(to, timeZone);
  const dayMs = 86_400_000;
  return Math.round(
    (Date.UTC(b.year, b.month - 1, b.day) -
      Date.UTC(a.year, a.month - 1, a.day)) /
      dayMs,
  );
}

/**
 * When a sold-out dish is expected back, as a phrase a waiter can say
 * verbatim. The model gets the phrase, not the timestamp: the waiter has
 * no clock in its context, and "tomorrow" computed here in the
 * restaurant's own timezone is right every time, where a model rendering
 * a raw ISO string is right only when it guesses the timezone correctly.
 */
export function backAtPhrase(
  availableAgainAt: string | null,
  timeZone: string,
  now: Date = new Date(),
): string | null {
  if (!availableAgainAt) return null;
  const back = new Date(availableAgainAt);
  if (Number.isNaN(back.getTime())) return null;

  const diff = localDayDiff(now, back, timeZone);
  if (diff <= 0) return "later today";
  if (diff === 1) return "tomorrow";
  const date = new Intl.DateTimeFormat("en-US", {
    timeZone,
    weekday: "short",
    month: "short",
    day: "numeric",
  }).format(back);
  return `on ${date}`;
}

export function soldOutMatch(input: {
  name: string;
  availableAgainAt: string | null;
  timeZone: string;
  now?: Date;
}): SoldOutMatch {
  return {
    name: input.name,
    backAt: backAtPhrase(input.availableAgainAt, input.timeZone, input.now),
  };
}
