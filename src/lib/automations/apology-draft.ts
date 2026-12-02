import "server-only";

import { freeModelDraft } from "@/lib/ai/free-draft";
import {
  acceptApologyDraft,
  apologyPrompt,
  parseApologyReply,
  templateApology,
  type ApologyContext,
} from "./review-core";

export interface ApologyDraft {
  text: string;
  source: "ai" | "template";
}

/**
 * A drafted apology for an unhappy guest (Growth Suite A3), on the free
 * drafting model behind the same rules as every owner-side draft
 * (src/lib/ai/free-draft.ts: free models only, retried, counted in
 * ai_usage). Every reply must pass acceptApologyDraft() — no offers,
 * amounts, links or review asks the owner didn't write — or it is
 * retried, and in the end replaced by the hand-written template. Always
 * returns a draft; it is a draft, and nothing is sent until the owner
 * edits (or not) and presses Send.
 */
export async function draftApology(
  context: ApologyContext,
  options: { restaurantId: string; budgetMs?: number; maxAttempts?: number },
): Promise<ApologyDraft> {
  const { system, user } = apologyPrompt(context);
  try {
    const result = await freeModelDraft({
      system,
      user,
      maxTokens: 400,
      parse: parseApologyReply,
      usable: acceptApologyDraft,
      restaurantId: options.restaurantId,
      budgetMs: options.budgetMs,
      maxAttempts: options.maxAttempts,
    });
    if (result.ok && acceptApologyDraft(result.value)) {
      return { text: result.value, source: "ai" };
    }
  } catch {
    // Falls through to the template: a draft is never worth an error.
  }
  return { text: templateApology(context), source: "template" };
}
