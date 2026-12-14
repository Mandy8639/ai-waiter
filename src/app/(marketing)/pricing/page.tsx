import Link from "next/link";
import { Check } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { PageHero } from "@/components/marketing/page-hero";
import { Section, SectionHeading } from "@/components/marketing/section";
import { Faq, type FaqItem } from "@/components/marketing/faq";
import { ClosingCta } from "@/components/marketing/closing-cta";
import { FoundingTable } from "@/components/marketing/founding-table";
import { getPublicPricing } from "@/lib/billing/public-pricing";
import { formatFeeBps, formatMonthlyPrice } from "@/lib/billing/format";

export const metadata = publicPageMetadata({
  title: "Pricing — Tableside",
  description:
    "Your first month is free. Then Starter is $19/month plus 1% of card payments — never on tips. The Founding Table, our first five restaurants, gets 90 days free, then $19/month locked for 12 months. Card processing is charged by Stripe or Square at their usual rates.",
  path: "/pricing",
});

/**
 * One pricing story (reconciled 2026-12-13): this page tells the same
 * story as the billing system, the owner dashboard and the Terms — the
 * plans as set on /admin, read through getPublicPricing so the page
 * cannot drift from what restaurants are actually charged. Free first
 * month for everyone; the Founding Table is offered on top of it: five
 * restaurants, 90 days free, then the Starter price ($19/month plus 1%
 * of card payments) locked for 12 months. During any free period the
 * platform fee is zero too (platform_fee_minor_units returns 0 while a
 * trial is running). Keep this page and the home page's Founding Table
 * section in step.
 */

const INCLUDED = [
  "QR menus for every table",
  "The AI waiter, with allergy care",
  "Live kitchen board and ticket printing",
  "Private guest feedback",
  "Guest Book, welcome rewards and loyalty points",
  "Review asks, reservation reminders and the Monday digest",
  "Staff app for iPhone and Android",
  "Card payments and split bills, when you're ready",
  "Menu import and translations",
];

const FAQ: FaqItem[] = [
  {
    q: "What does Tableside take from my orders?",
    a: "After your free month, your plan's monthly price plus its percentage of card payments — 1% on Starter — worked out on the food and drink total, never on tips. Tips are entirely yours, and orders paid in cash carry no Tableside fee at all.",
  },
  {
    q: "Who charges the card processing fee?",
    a: "Two separate things, both only when a guest pays by card: Stripe or Square charge their processing fee at the rates in your own account with them, and Tableside takes its plan percentage (1% on Starter) on the payment.",
  },
  {
    q: "What happens when my free month ends?",
    a: "Your plan begins — Starter is $19/month plus 1% of card payments. Founding Table restaurants get 90 days free instead, then the same $19/month locked for 12 months. If pricing ever changes, we'll tell you well before anything changes.",
  },
  {
    q: "What does the Founding Table include?",
    a: "90 days free, then $19/month locked for 12 months (the Starter plan, 1% of card payments), personal onboarding, your menu built from a photo, table codes, and every automation. 5 restaurants, applications close January 31, 2027.",
  },
  {
    q: "Do I have to buy hardware?",
    a: "No. A tablet or laptop you already own can run the kitchen board. A kitchen printer and a card reader are optional extras.",
  },
];

export default async function PricingPage() {
  const { plans, freeMonthDays } = await getPublicPricing();
  return (
    <>
      <PageHero
        eyebrow="Pricing"
        title={
          <>
            Free for a month.{" "}
            <em className="text-primary">Then one honest price.</em>
          </>
        }
        lead="No setup fee, and tips are never touched. Your first month is free; after that, plans start at $19/month plus 1% of card payments. The Founding Table — our first five restaurants — locks $19/month after 90 free days."
      />

      <Section labelledBy="plan-heading">
        <div className="grid gap-8 lg:grid-cols-[1.3fr_1fr]">
          <div className="bg-card rounded-3xl border p-8 shadow-[var(--shadow-card)] sm:p-10">
            <div className="flex flex-wrap items-baseline justify-between gap-4">
              <h2 id="plan-heading" className="mk-display text-4xl">
                Plans
              </h2>
              <p className="text-muted-foreground text-sm">
                Every plan starts with {freeMonthDays} free days.
              </p>
            </div>
            <div className="mt-8 flex flex-col gap-4">
              {plans.map((plan) => (
                <div
                  key={plan.slug}
                  className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-4 last:border-b-0 last:pb-0"
                >
                  <p className="font-medium">{plan.name}</p>
                  <p className="flex flex-wrap items-baseline gap-2">
                    <span className="mk-display text-3xl">
                      {formatMonthlyPrice(
                        plan.monthlyPriceCents,
                        plan.currency,
                      )}
                    </span>
                    <span className="text-muted-foreground text-sm">
                      per month, plus {formatFeeBps(plan.feeBps)} of card
                      payments
                    </span>
                  </p>
                </div>
              ))}
            </div>
            <p className="text-muted-foreground mt-6 text-sm">
              The card percentage is worked out on the food and drink total —
              never on tips.
            </p>
            <ul className="mt-8 grid gap-3 sm:grid-cols-2">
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
            <div className="mt-10 flex flex-wrap gap-3">
              <Link href="/signup" className={buttonVariants({ size: "lg" })}>
                Get started free
              </Link>
              <Link
                href="/demo"
                className={buttonVariants({ variant: "outline", size: "lg" })}
              >
                Try the live demo
              </Link>
            </div>
          </div>

          <div className="flex flex-col gap-6 rounded-3xl border border-dashed p-8 sm:p-10">
            <h3 className="mk-eyebrow text-muted-foreground">
              What you might pay elsewhere
            </h3>
            <dl className="flex flex-col gap-5 text-sm">
              <div>
                <dt className="font-medium">Card processing</dt>
                <dd className="text-muted-foreground mt-1">
                  Charged by Stripe or Square at your account&apos;s rates, only
                  when a guest pays by card.
                </dd>
              </div>
              <div>
                <dt className="font-medium">Optional hardware</dt>
                <dd className="text-muted-foreground mt-1">
                  A kitchen printer or card reader, if you want one. Neither is
                  required.
                </dd>
              </div>
              <div>
                <dt className="font-medium">Table codes</dt>
                <dd className="text-muted-foreground mt-1">
                  Print them yourself from the dashboard, on any printer.
                </dd>
              </div>
            </dl>
          </div>
        </div>
      </Section>

      <FoundingTable />

      <Section labelledBy="pricing-faq-heading" innerClassName="pt-0 sm:pt-0">
        <div className="grid gap-10 lg:grid-cols-[1fr_1.6fr]">
          <SectionHeading
            id="pricing-faq-heading"
            eyebrow="Questions"
            title="About the price."
          />
          <Faq items={FAQ} />
        </div>
      </Section>

      <ClosingCta />
    </>
  );
}
