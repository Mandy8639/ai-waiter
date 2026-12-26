/**
 * An allergy, not a preference. "No nuts please" belongs on the dish it was
 * said about; a ticket that says ALLERGY for every "no onions" is a ticket
 * the kitchen stops reading. Its own file so the kitchen board doesn't ship
 * the allergen lexicon to the browser.
 */
export const ALLERGY_WORDS =
  /\b(?:allergic|allerg(?:y|ies)|intoleran(?:t|ce)|anaphyla\w*|celiac|coeliac|epi-?pen)\b|एलर्जी/iu;

/**
 * Whether a note is one a cook must not miss: ours (allergy-note.ts), or a
 * guest typing "I'm allergic to nuts" in the cart's note box.
 */
export function isAllergyNote(note: string | null | undefined): boolean {
  return Boolean(note && ALLERGY_WORDS.test(note));
}
