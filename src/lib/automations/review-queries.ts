import "server-only";

import { createClient } from "@/lib/supabase/server";
import { emailConfig } from "@/lib/email/config";

/**
 * Reads for the reviews & recovery card (Growth Suite A3,
 * 20261205090000). Everything is read through the RLS-respecting client:
 * automation_sends and guest_recovery_alerts are owner/manager only, like
 * the guests they name, so the counts can never disagree with what the
 * database would let this person see. The tables postdate
 * database.types.ts, hence the loose handle (the reward-queries.ts
 * pattern).
 */

type Result<T> = { data: T[] | null; count: number | null; error: unknown };
interface Chain<T> extends PromiseLike<Result<T>> {
  eq: (column: string, value: unknown) => Chain<T>;
  in: (column: string, values: unknown[]) => Chain<T>;
  order: (column: string, options?: { ascending: boolean }) => Chain<T>;
  limit: (count: number) => Chain<T>;
}
type Loose = {
  from: <T = Record<string, unknown>>(
    table: string,
  ) => {
    select: (
      columns: string,
      options?: { count: "exact"; head: boolean },
    ) => Chain<T>;
  };
};

async function loose(): Promise<Loose> {
  return (await createClient()) as unknown as Loose;
}

export interface ReviewAutomationState {
  enabled: boolean;
  reviewUrl: string | null;
  emailConfigured: boolean;
  /** Review asks that actually went out (on their own or with an apology). */
  asksSent: number;
  /** Guests rated 1–2 stars: alerts raised to you. */
  alertsRaised: number;
  /** Visits logged but not emailed: no address, no consent, or no email on the server. */
  notSent: number;
  /** Asks waiting on an open alert. */
  held: number;
}

export async function getReviewAutomationState(
  restaurantId: string,
): Promise<ReviewAutomationState> {
  const db = await loose();
  const count = (table: string, filters: Record<string, string>) => {
    let chain = db
      .from(table)
      .select("id", { count: "exact", head: true })
      .eq("restaurant_id", restaurantId);
    for (const [column, value] of Object.entries(filters)) {
      chain = chain.eq(column, value);
    }
    return chain;
  };

  const [settings, restaurant, sent, alerts, skipped, held] = await Promise.all(
    [
      db
        .from<{ review_requests_enabled: boolean }>("restaurant_settings")
        .select("review_requests_enabled")
        .eq("restaurant_id", restaurantId),
      db
        .from<{ google_review_url: string | null }>("restaurants")
        .select("google_review_url")
        .eq("id", restaurantId),
      count("automation_sends", {
        automation: "review_request",
        status: "sent",
      }),
      count("guest_recovery_alerts", {}),
      count("automation_sends", {
        automation: "review_request",
        status: "skipped",
      }),
      count("automation_sends", {
        automation: "review_request",
        status: "held",
      }),
    ],
  );

  return {
    enabled: settings.data?.[0]?.review_requests_enabled ?? false,
    reviewUrl: restaurant.data?.[0]?.google_review_url ?? null,
    emailConfigured: emailConfig() !== null,
    asksSent: sent.count ?? 0,
    alertsRaised: alerts.count ?? 0,
    notSent: skipped.count ?? 0,
    held: held.count ?? 0,
  };
}

export interface RecoveryAlert {
  id: string;
  status: "open" | "apology_sent" | "dismissed";
  rating: number;
  comment: string | null;
  guestName: string;
  guestEmail: string | null;
  orderNumber: number | null;
  draft: string | null;
  draftSource: "ai" | "template" | null;
  draftCount: number;
  sentText: string | null;
  createdAt: string;
  resolvedAt: string | null;
  /** When the held review ask goes out on its own if nobody acts. */
  holdUntil: string | null;
  /** The visit's review ask is waiting on this alert (false for a late rating, 20261211090000). */
  reviewHeld: boolean;
}

/** Open alerts first, then the most recent closed ones. */
export async function getRecoveryAlerts(
  restaurantId: string,
): Promise<RecoveryAlert[]> {
  const db = await loose();
  const { data: alerts } = await db
    .from<{
      id: string;
      status: RecoveryAlert["status"];
      rating: number;
      guest_id: string;
      order_id: string;
      review_send_id: string;
      apology_draft: string | null;
      draft_source: RecoveryAlert["draftSource"];
      draft_count: number;
      apology_sent_text: string | null;
      created_at: string;
      resolved_at: string | null;
    }>("guest_recovery_alerts")
    .select(
      "id, status, rating, guest_id, order_id, review_send_id, apology_draft, draft_source, draft_count, apology_sent_text, created_at, resolved_at",
    )
    .eq("restaurant_id", restaurantId)
    .order("created_at", { ascending: false })
    .limit(30);
  const rows = alerts ?? [];
  if (rows.length === 0) return [];

  const guestIds = [...new Set(rows.map((r) => r.guest_id))];
  const orderIds = [...new Set(rows.map((r) => r.order_id))];
  const sendIds = rows.map((r) => r.review_send_id);
  const [guests, orders, feedback, sends] = await Promise.all([
    db
      .from<{ id: string; name: string; email: string | null }>("guests")
      .select("id, name, email")
      .in("id", guestIds),
    db
      .from<{ id: string; order_number: number }>("orders")
      .select("id, order_number")
      .in("id", orderIds),
    db
      .from<{ order_id: string; comment: string | null }>("order_feedback")
      .select("order_id, comment")
      .in("order_id", orderIds),
    db
      .from<{ id: string; hold_until: string | null; status: string }>(
        "automation_sends",
      )
      .select("id, hold_until, status")
      .in("id", sendIds),
  ]);
  const guestById = new Map((guests.data ?? []).map((g) => [g.id, g]));
  const orderById = new Map((orders.data ?? []).map((o) => [o.id, o]));
  const commentByOrder = new Map(
    (feedback.data ?? []).map((f) => [f.order_id, f.comment]),
  );
  const sendById = new Map((sends.data ?? []).map((s) => [s.id, s]));

  const mapped = rows.map((row): RecoveryAlert => ({
    id: row.id,
    status: row.status,
    rating: row.rating,
    comment: commentByOrder.get(row.order_id) ?? null,
    guestName: guestById.get(row.guest_id)?.name ?? "A guest",
    guestEmail: guestById.get(row.guest_id)?.email ?? null,
    orderNumber: orderById.get(row.order_id)?.order_number ?? null,
    draft: row.apology_draft,
    draftSource: row.draft_source,
    draftCount: row.draft_count,
    sentText: row.apology_sent_text,
    createdAt: row.created_at,
    resolvedAt: row.resolved_at,
    holdUntil:
      sendById.get(row.review_send_id)?.status === "held"
        ? (sendById.get(row.review_send_id)?.hold_until ?? null)
        : null,
    reviewHeld: sendById.get(row.review_send_id)?.status === "held",
  }));
  const open = mapped.filter((a) => a.status === "open");
  const closed = mapped.filter((a) => a.status !== "open").slice(0, 5);
  return [...open, ...closed];
}

export interface AutomationSendLogRow {
  id: string;
  automation: "review_request" | "recovery_apology";
  status: "pending" | "sent" | "failed" | "skipped" | "held";
  reason: string;
  channel: string | null;
  guestName: string;
  reviewLinkIncluded: boolean;
  createdAt: string;
}

/** The last few entries of the log, newest first, for the card's "recent activity". */
export async function getRecentAutomationSends(
  restaurantId: string,
  limit = 10,
): Promise<AutomationSendLogRow[]> {
  const db = await loose();
  const { data } = await db
    .from<{
      id: string;
      automation: AutomationSendLogRow["automation"];
      status: AutomationSendLogRow["status"];
      reason: string;
      channel: string | null;
      guest_id: string;
      review_link_included: boolean;
      updated_at: string;
    }>("automation_sends")
    .select(
      "id, automation, status, reason, channel, guest_id, review_link_included, updated_at",
    )
    .eq("restaurant_id", restaurantId)
    .order("updated_at", { ascending: false })
    .limit(limit);
  const rows = data ?? [];
  if (rows.length === 0) return [];
  const { data: guests } = await db
    .from<{ id: string; name: string }>("guests")
    .select("id, name")
    .in("id", [...new Set(rows.map((r) => r.guest_id))]);
  const nameById = new Map((guests ?? []).map((g) => [g.id, g.name]));
  return rows.map((row) => ({
    id: row.id,
    automation: row.automation,
    status: row.status,
    reason: row.reason,
    channel: row.channel,
    guestName: nameById.get(row.guest_id) ?? "A guest",
    reviewLinkIncluded: row.review_link_included,
    createdAt: row.updated_at,
  }));
}
