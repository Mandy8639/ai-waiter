import "server-only";
import { getUserMessages } from "@/lib/ai/conversation";
import { reportError } from "@/lib/observability/report";
import { kitchenAllergyNote } from "./allergy-note";

/**
 * What a guest told the AI waiter about an allergy, for the kitchen ticket.
 *
 * It never stops an order: a guest who can't order at all is worse off. A
 * failure is reported, never swallowed.
 *
 * The waiter's order tool uses this, so nothing here may load the service
 * role client. The shared table's version, which needs it, is
 * src/lib/table-groups/allergy-note.ts.
 */
export async function getSessionAllergyNote(
  sessionId: string,
): Promise<string | null> {
  try {
    return kitchenAllergyNote(await getUserMessages(sessionId));
  } catch (e) {
    reportError(e, { scope: "orders.allergy-note" });
    return null;
  }
}
