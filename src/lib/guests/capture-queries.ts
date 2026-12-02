import "server-only";

import { createClient } from "@/lib/supabase/server";
import type { GuestBookRow } from "./capture-core";

/**
 * Reads for guest capture (Growth Suite A1, 20261203090000). The guests
 * table and the guest_capture_enabled column postdate
 * database.types.ts, so the queries go through the same untyped cast
 * the wifi and reviews code uses; the database (RLS + the functions'
 * own checks) is the boundary regardless.
 */

type Rpc = (
  fn: string,
  args?: Record<string, unknown>,
) => Promise<{ data: unknown; error: unknown }>;

export interface GuestCaptureState {
  restaurantId: string;
  enabled: boolean;
  captured: boolean;
}

/**
 * For the diner menu page: should this seated guest be offered the
 * capture card? Null for anyone without an active session (a signed-out
 * browser, staff, a session at another restaurant is the caller's to
 * compare). Any error reads as "don't offer": a menu never breaks over
 * a marketing card.
 */
export async function getGuestCaptureState(): Promise<GuestCaptureState | null> {
  const supabase = await createClient();
  const { data, error } = await (supabase.rpc.bind(supabase) as unknown as Rpc)(
    "guest_capture_state",
  );
  if (error || !Array.isArray(data) || !data[0]) return null;
  const row = data[0] as {
    restaurant_id: string;
    enabled: boolean;
    captured: boolean;
  };
  return {
    restaurantId: row.restaurant_id,
    enabled: row.enabled,
    captured: row.captured,
  };
}

interface GuestRow {
  name: string;
  phone_e164: string;
  email: string | null;
  birthday_md: string | null;
  visit_count: number;
  points: number;
  last_visit_at: string;
  first_seen_at: string;
}

type GuestsFrom = (table: string) => {
  select: (columns: string) => {
    eq: (
      column: string,
      value: string,
    ) => {
      order: (
        column: string,
        options: { ascending: boolean },
      ) => {
        limit: (n: number) => Promise<{
          data: GuestRow[] | null;
          error: { message: string } | null;
          count?: number | null;
        }>;
        or: (filter: string) => {
          limit: (n: number) => Promise<{
            data: GuestRow[] | null;
            error: { message: string } | null;
          }>;
        };
      };
    };
  };
};

function toGuestBookRow(row: GuestRow): GuestBookRow {
  return {
    name: row.name,
    phoneE164: row.phone_e164,
    email: row.email,
    birthdayMd: row.birthday_md,
    visitCount: row.visit_count,
    points: row.points,
    lastVisitAt: row.last_visit_at,
    firstSeenAt: row.first_seen_at,
  };
}

const GUEST_COLUMNS =
  "name, phone_e164, email, birthday_md, visit_count, points, last_visit_at, first_seen_at";

/** The Guest Book's page size: one restaurant's regulars, not a warehouse. */
export const GUEST_BOOK_LIMIT = 500;

/**
 * The Guest Book list for one restaurant, most recent visit first.
 * RLS (guests_select_owner_manager) is what scopes this to the
 * restaurant and to owners/managers; the eq() here is the query, not
 * the protection. A search matches name, phone or email.
 */
export async function getGuestBook(
  restaurantId: string,
  search: string,
): Promise<GuestBookRow[]> {
  const supabase = await createClient();
  const from = supabase.from.bind(supabase) as unknown as GuestsFrom;
  const base = from("guests")
    .select(GUEST_COLUMNS)
    .eq("restaurant_id", restaurantId)
    .order("last_visit_at", { ascending: false });

  const term = search.trim().replace(/[%_,()]/g, "");
  const { data, error } = term
    ? await base
        .or(
          `name.ilike.%${term}%,phone_e164.ilike.%${term}%,email.ilike.%${term}%`,
        )
        .limit(GUEST_BOOK_LIMIT)
    : await base.limit(GUEST_BOOK_LIMIT);
  if (error || !data) return [];
  return data.map(toGuestBookRow);
}

export interface GuestCaptureStats {
  guestsCaptured: number;
  totalVisits: number;
  captureEnabled: boolean;
}

/**
 * The Automations hub's numbers for the capture card: how many guests
 * are in the book, how many sittings they account for, and whether the
 * offer is switched on. Read from the guests rows themselves (RLS
 * scopes them), so the counts can never disagree with the list below
 * them by more than a page load.
 */
export async function getGuestCaptureStats(
  restaurantId: string,
): Promise<GuestCaptureStats> {
  const supabase = await createClient();
  const from = supabase.from.bind(supabase) as unknown as (table: string) => {
    select: (
      columns: string,
      options?: { count: string; head: boolean },
    ) => {
      eq: (
        column: string,
        value: string,
      ) => Promise<{
        data: Record<string, unknown>[] | null;
        count: number | null;
        error: unknown;
      }>;
    };
  };

  const guestsResult = await from("guests")
    .select("visit_count", { count: "exact", head: false })
    .eq("restaurant_id", restaurantId);
  const rows = guestsResult.data ?? [];
  const totalVisits = rows.reduce(
    (sum, row) => sum + Number(row.visit_count ?? 0),
    0,
  );

  const settingsResult = await from("restaurant_settings")
    .select("guest_capture_enabled")
    .eq("restaurant_id", restaurantId);
  const enabled =
    (settingsResult.data?.[0]?.guest_capture_enabled as boolean | undefined) ??
    false;

  return {
    guestsCaptured: guestsResult.count ?? rows.length,
    totalVisits,
    captureEnabled: enabled,
  };
}
