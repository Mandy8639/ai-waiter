import {
  ALLERGEN_LABELS,
  type AllergenGroup,
} from "@/lib/menu-graph/allergen-lexicon";
import { deniesAllergy, groupsNamedIn } from "@/lib/ai/tools/allergy-hold";
import { ALLERGY_WORDS } from "./is-allergy-note";

/**
 * The allergy line on a kitchen ticket.
 *
 * A guest who tells the waiter "I'm allergic to nuts" has told the
 * restaurant, as far as they know. Until 2026-12-26 they had only told the
 * chat: the allergy hold kept flagged dishes out of the cart, but nothing
 * carried the allergy to the person cooking the dishes that went in. It
 * reached the ticket only if the model happened to write it in a note.
 *
 * So it's code, on the one path every guest order takes (submit-order.ts
 * and the shared table's submitTableGroupOrder), whether the waiter or the
 * guest's own button sends it.
 *
 * It uses the order's customer note, which the kitchen board, both printed
 * tickets and Clover already show. The guest's own words are always
 * quoted: the allergen list knows ten groups, and "allergic to nuts and
 * kiwi" must not reach the cook as just "Tree nuts".
 *
 * Pure: unit-tested in tests/unit/allergy-note.test.ts.
 */

/** orders_customer_note_length, and submit_order()'s own check. */
export const MAX_ORDER_NOTE = 500;
const MAX_ALLERGY_NOTE = 300;
const MAX_QUOTE = 90;
const MAX_QUOTES = 3;

const CANNOT_EAT = /\b(?:can'?t|can\s*not)\s+(?:have|eat)\b/i;
/** Someone has it, as opposed to "do you have an allergy menu?". */
const SOMEONE_HAS_IT =
  /\b(?:i|i'm|im|my|we|he|she|son|daughter|wife|husband|partner|kid|child|friend|mujhe|mera|meri|mere)\b|मुझे|मेर/iu;

const tidy = (text: string) => text.replace(/\s+/g, " ").trim();
const cut = (text: string, max: number) =>
  text.length <= max ? text : `${text.slice(0, max - 1).trimEnd()}…`;

/** The allergy line for one guest's messages, oldest first, or null. */
export function kitchenAllergyNote(userMessages: string[]): string | null {
  const said: { quote: string; groups: AllergenGroup[] }[] = [];
  const retracted = (g: AllergenGroup) => {
    for (const s of said) s.groups = s.groups.filter((x) => x !== g);
  };

  for (const message of userMessages) {
    const clauses = message
      .split(/[.!?;\n।]+|\bbut\b/i)
      .map(tidy)
      .filter(Boolean);
    for (const clause of clauses) {
      let groups = groupsNamedIn(clause);
      if (deniesAllergy(clause)) {
        const had = said.filter((s) => s.groups.length > 0);
        groups.forEach(retracted);
        // Everything that statement named has been taken back.
        for (const s of had) {
          if (s.groups.length === 0) said.splice(said.indexOf(s), 1);
        }
        continue;
      }
      const allergy = ALLERGY_WORDS.test(clause);
      if (allergy && groups.length === 0) {
        if (!SOMEONE_HAS_IT.test(clause)) continue;
        // "Does it have nuts? My son is allergic."
        if (refersBack(clause)) {
          groups = clauses
            .filter((c) => c !== clause && !deniesAllergy(c))
            .flatMap(groupsNamedIn);
        }
      } else if (!allergy && !(CANNOT_EAT.test(clause) && groups.length > 0)) {
        continue;
      }
      said.push({ quote: clause, groups: [...groups] });
    }
  }
  if (said.length === 0) return null;

  const labels = [...new Set(said.flatMap((s) => s.groups))].map(
    (g) => ALLERGEN_LABELS[g],
  );
  const quotes = [...new Set(said.map((s) => cut(s.quote, MAX_QUOTE)))]
    // The latest ones, if a guest kept adding to it.
    .slice(-MAX_QUOTES)
    .map((q) => `"${q}"`)
    .join(", ");
  return cut(
    `ALLERGY: ${labels.length > 0 ? `${labels.join(", ")}. ` : ""}Guest said ${quotes}`,
    MAX_ALLERGY_NOTE,
  );
}

/** "is allergic", "allergic to it": the allergen was named somewhere else. */
export function refersBack(clause: string): boolean {
  return /\ballergic\b(?!\s+to\b)|\ballergic\s+to\s+(?:it|that|this|those|them|these)\b/i.test(
    clause,
  );
}

/** Several guests at one table: each one's line, the sender's first. */
export function tableAllergyNote(guests: string[][]): string | null {
  const notes = guests
    .map(kitchenAllergyNote)
    .filter((n): n is string => n !== null);
  return notes.length > 0
    ? cut([...new Set(notes)].join("\n"), MAX_ALLERGY_NOTE)
    : null;
}

/** The allergy first, then whatever the guest typed, within the limit. */
export function withAllergyNote(
  allergy: string | null,
  guestNote: string | undefined,
): string | undefined {
  if (!allergy) return guestNote;
  if (!guestNote) return allergy;
  return cut(`${allergy}\n${guestNote}`, MAX_ORDER_NOTE);
}
