import "server-only";
import { createClient } from "@/lib/supabase/server";
import {
  summarizeIncidents,
  type IncidentKind,
  type IncidentRow,
} from "./watchdog-core";

/**
 * The overview's "AI waiter" section (watchdog, 20261206090000): the
 * last 24 hours of troubled waiter turns, read under RLS — owners and
 * managers only, like the policy on ai_waiter_incidents. Any read error
 * reads as "nothing to show": the overview never breaks over this.
 */
export interface WaiterHealth {
  summary: ReturnType<typeof summarizeIncidents>;
  recent: Array<{
    id: string;
    kind: IncidentKind;
    createdAt: string;
    table: string | null;
    latencyMs: number;
    model: string | null;
  }>;
}

export async function getWaiterHealth(
  restaurantId: string,
): Promise<WaiterHealth> {
  const supabase = await createClient();
  const from = supabase.from.bind(supabase) as unknown as (table: string) => {
    select: (columns: string) => {
      eq: (
        column: string,
        value: string,
      ) => {
        gte: (
          column: string,
          value: string,
        ) => {
          order: (
            column: string,
            options: { ascending: boolean },
          ) => {
            limit: (n: number) => Promise<{
              data: Array<{
                id: string;
                kind: IncidentKind;
                created_at: string;
                latency_ms: number;
                model: string | null;
                table_id: string | null;
              }> | null;
            }>;
          };
        };
      };
    };
  };
  const since = new Date(Date.now() - 24 * 3_600_000).toISOString();
  const { data } = await from("ai_waiter_incidents")
    .select("id, kind, created_at, latency_ms, model, table_id")
    .eq("restaurant_id", restaurantId)
    .gte("created_at", since)
    .order("created_at", { ascending: false })
    .limit(200);
  const rows = data ?? [];

  const tableIds = [
    ...new Set(rows.map((r) => r.table_id).filter(Boolean)),
  ] as string[];
  const { data: tables } = tableIds.length
    ? await supabase
        .from("tables")
        .select("id, table_number, display_name")
        .in("id", tableIds)
    : { data: [] };
  const tableName = new Map(
    (tables ?? []).map((t) => [
      t.id,
      t.display_name?.trim() || `Table ${t.table_number}`,
    ]),
  );

  const incidentRows: IncidentRow[] = rows.map((r) => ({
    kind: r.kind,
    createdAt: r.created_at,
  }));
  return {
    summary: summarizeIncidents(incidentRows),
    recent: rows.slice(0, 8).map((r) => ({
      id: r.id,
      kind: r.kind,
      createdAt: r.created_at,
      table: r.table_id ? (tableName.get(r.table_id) ?? null) : null,
      latencyMs: r.latency_ms,
      model: r.model,
    })),
  };
}
