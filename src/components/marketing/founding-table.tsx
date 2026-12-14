import { Check } from "lucide-react";
import { Section } from "./section";
import { FoundingTableForm } from "./founding-table-form";

/**
 * Pricing, Founding Table edition (reconciled with billing 2026-12-13):
 * the site tells the same story as the billing system, the dashboard and
 * the Terms. Tableside's first month is free for every restaurant; the
 * Founding Table is the first five restaurants on 90 days free, then the
 * Starter price — $19/month plus 1% of card payments — locked for 12
 * months, applications closing January 31, 2027. During the free days
 * the platform fee is zero as well; card processing is only ever charged
 * by Stripe or Square, and only if the owner switches card payments on.
 */
const INCLUDED = [
  "Personal onboarding, done with you",
  "Your menu built from a photo",
  "Table codes for every table",
  "The waiter, the kitchen board and every automation",
];

export function FoundingTable() {
  return (
    <Section id="founding-table" labelledBy="founding-heading">
      <div className="bg-card grid gap-10 rounded-3xl border p-8 sm:p-12 lg:grid-cols-[1.1fr_1fr]">
        <div className="flex flex-col gap-5">
          <p className="mk-eyebrow text-primary">
            Pricing — the Founding Table
          </p>
          <h2 id="founding-heading" className="mk-display text-4xl sm:text-5xl">
            Free to start.{" "}
            <em className="text-primary">
              Founding restaurants pay $19 — locked.
            </em>
          </h2>
          <p className="text-muted-foreground text-pretty">
            Tableside&apos;s first month is free for every restaurant. The
            Founding Table is our first five restaurants:{" "}
            <strong className="text-foreground font-semibold">
              90 days completely free, then $19/month, locked for 12 months
            </strong>{" "}
            — the Starter plan at today&apos;s price, with onboarding done with
            you, your menu built from a photo, and a direct line to the team
            building it.
          </p>
          <ul className="flex flex-col gap-2.5">
            {INCLUDED.map((item) => (
              <li key={item} className="flex gap-3 text-sm">
                <Check
                  className="text-primary mt-0.5 size-4 shrink-0"
                  aria-hidden
                />
                {item}
              </li>
            ))}
          </ul>
          <p className="text-sm font-medium">
            5 seats · Applications close January 31, 2027
          </p>
          <p className="text-muted-foreground text-sm text-pretty">
            If card payments are switched on, Stripe or Square charge their
            usual processing fee — exactly as they do today. Tableside takes
            nothing during your 90 free days; after that, 1% of card payments,
            never on tips. Nothing else is charged.
          </p>
        </div>
        <div id="apply" className="flex scroll-mt-24 flex-col gap-5">
          <h3 className="text-xl font-semibold tracking-tight">
            Claim your seat
          </h3>
          <FoundingTableForm />
        </div>
      </div>
    </Section>
  );
}
