import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { OrderNote } from "@/components/kitchen/order-note";
import { kitchenTicketHtml, TEST_TICKET } from "@/lib/kitchen/ticket-core";
import { kitchenTicketDoc } from "@/lib/printing/documents";

// An allergy is above the dishes on both printed tickets and stands out on
// the board; an ordinary note stays where it was.

const NOTE = `ALLERGY: Tree nuts. Guest said "I'm allergic to nuts"\nextra napkins`;

const html = (customerNote: string) =>
  kitchenTicketHtml(
    { ...TEST_TICKET, customerNote },
    { restaurantName: "Test", timeZone: "UTC", paper: "80mm" },
  );

const printed = (customerNote: string) =>
  kitchenTicketDoc(
    {
      orderNumber: 7,
      createdAt: "2026-12-26T18:00:00.000Z",
      placeLabel: "Table 7",
      customerNote,
      subtotal: 16,
      tax: 0,
      serviceCharge: 0,
      total: 16,
      currency: "USD",
      items: [
        {
          quantity: 1,
          itemName: "Coconut Curry",
          lineTotal: 16,
          stationId: null,
          modifiers: [],
          spicePreference: null,
          notes: null,
        },
      ],
    },
    {
      restaurant: { name: "Test", address: null, phone: null, timeZone: "UTC" },
    },
  )!.lines.flatMap((l) => (l.kind === "text" ? [l.text] : []));

describe("the printed ticket", () => {
  it("puts an allergy above the dishes, once", () => {
    const page = html(NOTE);
    expect(page.indexOf("ALLERGY: Tree nuts")).toBeLessThan(
      page.indexOf("Sample dish"),
    );
    expect(page.split("ALLERGY: Tree nuts")).toHaveLength(2);

    const rows = printed(NOTE);
    const allergy = rows.findIndex((r) => r.startsWith("ALLERGY: Tree nuts"));
    expect(allergy).toBeGreaterThan(-1);
    expect(allergy).toBeLessThan(rows.indexOf("1 x Coconut Curry"));
    expect(rows).toContain("extra napkins");
    expect(rows.every((r) => !r.includes("\n"))).toBe(true);
  });

  it("still escapes what the guest typed", () => {
    expect(html('ALLERGY: "<img src=x>"')).not.toContain("<img");
  });

  it("leaves an ordinary note under them", () => {
    expect(html("extra napkins")).toContain("Order note:");
    expect(printed("extra napkins").at(-1)).toBe("Note: extra napkins");
  });
});

describe("the board", () => {
  it("shows an allergy without the ordinary note's label", () => {
    const { container } = render(<OrderNote note={NOTE} />);
    expect(screen.getByText(/ALLERGY: Tree nuts/)).toBeTruthy();
    expect(container.querySelector("svg")).toBeTruthy();
    expect(screen.queryByText("Note:")).toBeNull();
  });

  it("treats a typed allergy the same way", () => {
    const { container } = render(<OrderNote note="I'm allergic to nuts" />);
    expect(container.querySelector("svg")).toBeTruthy();
  });

  it("keeps an ordinary note plain", () => {
    const { container } = render(<OrderNote note="extra napkins" />);
    expect(screen.getByText("Note:")).toBeTruthy();
    expect(container.querySelector("svg")).toBeNull();
  });
});
