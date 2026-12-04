"use client";

import { useState, type FormEvent } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { SUPPORT_CONTACT_EMAIL } from "@/lib/legal/support";

/**
 * Founding Table application form.
 *
 * TODO(launch): there is no lead-capture endpoint in the product yet.
 * Until one exists, submitting opens the visitor's own email app with the
 * application pre-addressed to SUPPORT_CONTACT_EMAIL — the tableside.menu
 * address that already forwards to the owner's inbox today (see
 * src/lib/legal/support.ts). Nothing is posted anywhere and nothing is
 * silently dropped: the visitor sees exactly what will be sent and sends
 * it themselves. Replace this hand-off with a real POST endpoint before
 * the Founding Table campaign leans on this form.
 */
const ORDERING_OPTIONS = [
  "Servers take every order",
  "At the counter",
  "Another QR menu",
  "By phone",
  "A mix of these",
];

const selectClassName =
  "border-input focus-visible:border-ring focus-visible:ring-ring/50 h-8 w-full min-w-0 rounded-lg border bg-transparent px-2.5 py-1 text-base transition-colors outline-none focus-visible:ring-3 md:text-sm";

export function FoundingTableForm() {
  const [sent, setSent] = useState(false);

  function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    const get = (name: string) => String(data.get(name) ?? "").trim();
    const lines = [
      `Restaurant: ${get("restaurant")}`,
      `Name: ${get("name")}`,
      `Phone: ${get("phone")}`,
      `Email: ${get("email")}`,
      `Location: ${get("location")}`,
      `How guests order today: ${get("ordering")}`,
    ];
    const href = `mailto:${SUPPORT_CONTACT_EMAIL}?subject=${encodeURIComponent(
      `Founding Table application — ${get("restaurant")}`,
    )}&body=${encodeURIComponent(lines.join("\n"))}`;
    window.location.href = href;
    setSent(true);
  }

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-5">
      <div className="grid gap-5 sm:grid-cols-2">
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-restaurant">Restaurant name</Label>
          <Input
            id="ft-restaurant"
            name="restaurant"
            required
            autoComplete="organization"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-name">Your name</Label>
          <Input id="ft-name" name="name" required autoComplete="name" />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-phone">Phone</Label>
          <Input
            id="ft-phone"
            name="phone"
            type="tel"
            required
            autoComplete="tel"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-email">Email</Label>
          <Input
            id="ft-email"
            name="email"
            type="email"
            required
            autoComplete="email"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-location">Where is your restaurant?</Label>
          <Input
            id="ft-location"
            name="location"
            placeholder="City / neighbourhood"
            required
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label htmlFor="ft-ordering">How do guests order today?</Label>
          <select
            id="ft-ordering"
            name="ordering"
            className={selectClassName}
            defaultValue={ORDERING_OPTIONS[0]}
          >
            {ORDERING_OPTIONS.map((option) => (
              <option key={option} value={option}>
                {option}
              </option>
            ))}
          </select>
        </div>
      </div>
      <div className="flex flex-col gap-3">
        <Button type="submit" size="lg" className="self-start">
          Apply for the Founding Table
        </Button>
        <p className="text-muted-foreground text-sm">
          We reply within 2 working days. Applying doesn&apos;t commit you to
          anything.
        </p>
        {sent ? (
          <p role="status" className="text-sm font-medium">
            Your email app should now open with your application addressed to
            the Tableside team — press send there and we&apos;ll take it from
            that point.
          </p>
        ) : null}
      </div>
    </form>
  );
}
