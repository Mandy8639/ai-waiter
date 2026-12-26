import { describe, expect, it } from "vitest";
import {
  kitchenAllergyNote,
  MAX_ORDER_NOTE,
  tableAllergyNote,
  withAllergyNote,
} from "@/lib/orders/allergy-note";
import { isAllergyNote } from "@/lib/orders/is-allergy-note";
import { statedAllergies } from "@/lib/ai/tools/allergy-hold";

// An allergy a guest tells the waiter goes on the kitchen's ticket, in code
// (src/lib/orders/allergy-note.ts).

describe("kitchenAllergyNote", () => {
  it.each([
    ["I'm allergic to nuts", "Tree nuts"],
    ["What can I eat with a nut allergy?", "Tree nuts"],
    ["I have a dairy intolerance", "Dairy"],
    ["mujhe doodh se allergy hai", "Dairy"],
    ["मुझे मूंगफली से एलर्जी है", "Peanuts"],
    ["my wife can't eat gluten", "Gluten"],
    ["I'm lactose intolerant", "Dairy"],
  ])("%s → %s", (said, label) => {
    const note = kitchenAllergyNote([said]);
    expect(note).toContain(`ALLERGY: ${label}`);
    expect(note).toContain("Guest said");
    expect(isAllergyNote(note)).toBe(true);
  });

  it("keeps the guest's words, so an allergen we don't know still reaches the cook", () => {
    expect(kitchenAllergyNote(["I'm allergic to nuts and kiwi"])).toBe(
      `ALLERGY: Tree nuts. Guest said "I'm allergic to nuts and kiwi"`,
    );
    expect(kitchenAllergyNote(["I'm allergic to kiwi. One naan"])).toBe(
      `ALLERGY: Guest said "I'm allergic to kiwi"`,
    );
  });

  it("doesn't blame the dish in the next sentence", () => {
    expect(
      kitchenAllergyNote(["I'm allergic to kiwi. Can I have the fish?"]),
    ).not.toContain("Fish");
  });

  it("reads an allergy whose allergen was named in the question before it", () => {
    expect(
      kitchenAllergyNote(["Does it have nuts? My son is allergic."]),
    ).toContain("ALLERGY: Tree nuts");
  });

  it.each([
    [["No nuts please"]],
    [["Is the naan gluten free?"]],
    [["Do you have an allergy menu?"]],
    [["Does this have dairy?"]],
    [["I'm not allergic to anything"]],
    [["No allergies"]],
    [["Two masala chai"]],
    [[]],
  ])("a preference or a question isn't an allergy: %j", (messages) => {
    expect(kitchenAllergyNote(messages)).toBeNull();
  });

  it("takes one back when the guest does, and only that one", () => {
    expect(
      kitchenAllergyNote([
        "I'm allergic to nuts",
        "Sorry, I'm not allergic to nuts",
      ]),
    ).toBeNull();
    const note = kitchenAllergyNote([
      "I'm allergic to nuts",
      "I'm allergic to dairy",
      "Actually I'm not allergic to nuts",
    ]);
    expect(note).toContain("ALLERGY: Dairy");
    expect(note).not.toContain("Tree nuts");
  });

  it("can't be stretched past one short block, or onto extra lines", () => {
    const note = kitchenAllergyNote([
      `I'm allergic to nuts\n${"x".repeat(900)}`,
      `I'm allergic to dairy ${"y ".repeat(400)}`,
    ])!;
    expect(note.length).toBeLessThanOrEqual(300);
    expect(note).not.toContain("\n");
  });
});

describe("the order's note", () => {
  it("puts the allergy first and never exceeds the database's limit", () => {
    const allergy = kitchenAllergyNote(["I'm allergic to nuts"]);
    expect(withAllergyNote(allergy, "extra napkins")).toMatch(
      /^ALLERGY: Tree nuts[^\n]*\nextra napkins$/,
    );
    expect(withAllergyNote(allergy, "n".repeat(500))!.length).toBe(
      MAX_ORDER_NOTE,
    );
    expect(withAllergyNote(allergy, undefined)).toBe(allergy);
  });

  it("changes nothing for a guest without one", () => {
    expect(withAllergyNote(null, "extra napkins")).toBe("extra napkins");
    expect(withAllergyNote(null, undefined)).toBeUndefined();
  });

  it("carries everyone's at a shared table", () => {
    const note = tableAllergyNote([
      ["One chai"],
      ["I'm allergic to nuts"],
      ["I have a dairy allergy"],
    ]);
    expect(note).toContain("Tree nuts");
    expect(note).toContain("Dairy");
    expect(tableAllergyNote([["One chai"], []])).toBeNull();
  });
});

describe("the hold sees an allergy split over two sentences", () => {
  it("holds for it", () => {
    expect(statedAllergies(["Does it have nuts? My son is allergic."])).toEqual(
      ["nuts"],
    );
    expect(statedAllergies(["Does it have nuts?"])).toEqual([]);
    expect(
      statedAllergies(["I'm allergic to kiwi. Can I have the fish?"]),
    ).toEqual([]);
  });
});
