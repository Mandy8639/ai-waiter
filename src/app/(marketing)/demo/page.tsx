import Link from "next/link";
import { ArrowRight, MessageCircle } from "lucide-react";
import { buttonVariants } from "@/components/ui/button";
import { publicPageMetadata } from "@/lib/seo/metadata";
import { generateTableQrDataUrl, getRequestOrigin } from "@/lib/tables/qr";
import { getDemoTablePath } from "@/lib/marketing/demo-table";
import { DEMO_RESTAURANT_SLUG } from "@/lib/marketing/content";
import { isChefEnabled } from "@/lib/chef/feature";
import { PageHero } from "@/components/marketing/page-hero";
import { Section, SectionHeading } from "@/components/marketing/section";
import { ClosingCta } from "@/components/marketing/closing-cta";

export const metadata = publicPageMetadata({
  title: "Live demo — Tableside",
  description:
    "Open a demo restaurant's menu on your phone and ask anything about the food. No sign-up.",
  path: "/demo",
});

const TRY_ASKING = [
  "Something filling, not too spicy?",
  "What can I eat with a nut allergy?",
  "What's vegetarian and ready quickly?",
  "Coconut curry kitna spicy hai?",
];

/**
 * The live demo: a fictional restaurant (scripts/create-demo-restaurant.ts)
 * a prospective owner can open as a guest. Until that restaurant exists,
 * or while it's switched off, the page says so instead of offering a
 * link that would 404.
 */
export default async function DemoPage() {
  // A table link, not the bare menu: the waiter and ordering only exist
  // inside a table session.
  const tablePath = await getDemoTablePath();
  const live = tablePath !== null;
  // Name the guide the demo actually shows: the Chef where CHEF_RESTAURANTS
  // includes the demo, the plain waiter otherwise.
  const guide = isChefEnabled(DEMO_RESTAURANT_SLUG) ? "the Chef" : "the waiter";
  const qr = tablePath
    ? await generateTableQrDataUrl(`${await getRequestOrigin()}${tablePath}`)
    : null;

  return (
    <>
      <PageHero
        eyebrow="Live demo"
        title={
          <>
            Be the guest. <em className="text-primary">Ask {guide}.</em>
          </>
        }
        lead={`Lantern Table is a demo restaurant. Open its menu the way a guest would, and ask ${guide} anything about the food. No sign-up.`}
      />

      <Section labelledBy="demo-heading">
        <div className="grid items-start gap-12 lg:grid-cols-[1fr_1fr]">
          <div className="bg-card flex min-w-0 flex-col items-center gap-6 rounded-3xl border p-6 text-center sm:p-10">
            <h2 id="demo-heading" className="mk-display text-4xl">
              {live ? (
                <>
                  <span className="lg:hidden">Open the demo</span>
                  <span className="hidden lg:inline">Scan, or tap to open</span>
                </>
              ) : (
                "The demo is being set up"
              )}
            </h2>
            {qr ? (
              <>
                {/* Only on a big screen: a phone can't scan itself. */}
                {/* eslint-disable-next-line @next/next/no-img-element -- a generated data URL */}
                <img
                  src={qr}
                  alt="QR code that opens the Lantern Table demo menu"
                  width={208}
                  height={208}
                  className="hidden h-auto max-w-full rounded-xl border bg-white p-2 lg:block"
                />
                <p className="text-muted-foreground hidden text-sm lg:block">
                  Point your phone&apos;s camera at the code, just like a guest
                  at the table.
                </p>
                {/* A plain <a>, not <Link>: the table link is a route that
                    starts a guest session, and Link would prefetch it. */}
                <a href={tablePath!} className={buttonVariants({ size: "lg" })}>
                  Open the demo menu
                  <ArrowRight data-icon="inline-end" />
                </a>
                <p className="text-muted-foreground text-xs">
                  Demo orders aren&apos;t cooked or charged.
                </p>
              </>
            ) : (
              <>
                <p className="text-muted-foreground max-w-sm">
                  It will be here shortly. In the meantime, create a free
                  account and see your own menu with the waiter in it.
                </p>
                <Link href="/signup" className={buttonVariants({ size: "lg" })}>
                  Get started free
                </Link>
              </>
            )}
          </div>

          <div className="flex min-w-0 flex-col gap-8">
            <SectionHeading
              eyebrow="Try asking"
              title="Talk to it like you'd talk to a server."
            />
            <ul className="flex flex-col gap-3">
              {TRY_ASKING.map((q) => (
                <li
                  key={q}
                  className="bg-ai-soft text-ai-foreground flex items-center gap-3 rounded-2xl px-4 py-3"
                >
                  <MessageCircle className="size-4 shrink-0" aria-hidden />
                  {q}
                </li>
              ))}
            </ul>
            <p className="text-muted-foreground text-sm">
              Tell it about an allergy, then order something that has it, and
              see what happens.
            </p>
          </div>
        </div>
      </Section>

      <ClosingCta />
    </>
  );
}
