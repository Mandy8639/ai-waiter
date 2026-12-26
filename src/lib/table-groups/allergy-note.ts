import "server-only";
import { createAdminClient } from "@/lib/supabase/admin";
import { reportError } from "@/lib/observability/report";
import { tableAllergyNote } from "@/lib/orders/allergy-note";
import { getSessionAllergyNote } from "@/lib/orders/allergy-note-queries";

/**
 * What anyone ordering together told the waiter about an allergy, for the
 * kitchen ticket. Row level security rightly stops
 * one guest reading another's chat, so this reads with the service role and
 * keeps only the allergy line. `sessionId` must be the caller's own,
 * verified session: the group is looked up from it, never passed in.
 */
export async function getTableAllergyNote(
  sessionId: string,
): Promise<string | null> {
  try {
    const admin = createAdminClient();
    // These tables postdate database.types.ts.
    const members = admin.from("table_group_members" as "tables");
    const { data: mine, error: mineError } = await members
      .select("group_id, table_groups!inner(status)" as "id")
      .eq("session_id" as "id", sessionId)
      .eq("table_groups.status" as "id", "open")
      .order("joined_at" as "id", { ascending: false })
      .limit(1);
    if (mineError) throw mineError;
    const groupId = (mine as unknown as { group_id: string }[] | null)?.[0]
      ?.group_id;
    if (!groupId) return getSessionAllergyNote(sessionId);

    const { data: everyone, error: membersError } = await admin
      .from("table_group_members" as "tables")
      .select("session_id" as "id")
      .eq("group_id" as "id", groupId);
    if (membersError) throw membersError;
    const ids = ((everyone ?? []) as unknown as { session_id: string }[]).map(
      (m) => m.session_id,
    );

    const { data: messages, error: messagesError } = await admin
      .from("ai_conversation_messages")
      .select("customer_session_id, content")
      .in("customer_session_id", ids)
      .eq("role", "user")
      .order("created_at", { ascending: true })
      .limit(1000);
    if (messagesError) throw messagesError;

    const senderFirst = [sessionId, ...ids.filter((id) => id !== sessionId)];
    return tableAllergyNote(
      senderFirst.map((id) =>
        (messages ?? [])
          .filter((m) => m.customer_session_id === id)
          .map((m) => m.content),
      ),
    );
  } catch (e) {
    reportError(e, { scope: "orders.table-allergy-note" });
    // The sender's own is still readable without the service role.
    return getSessionAllergyNote(sessionId);
  }
}
