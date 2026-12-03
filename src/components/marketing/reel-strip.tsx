import { ArrowUpRight, Play } from "lucide-react";
import { Reveal } from "./reveal";
import { Section, SectionHeading } from "./section";

const INSTAGRAM_PROFILE = "https://www.instagram.com/tableside.menu";

/**
 * The Instagram reels, given a home on the site. These are Tableside's own
 * published reels — real posts, linked, not embedded numbers or quotes.
 * "What Happens After Dinner" predates the slate's permalink records, so
 * its card links to the profile, where it is pinned in the grid.
 */
const REELS = [
  {
    title: "Five Questions, One Server",
    line: "Five tables ask at once. The waiter answers every one.",
    href: "https://www.instagram.com/reel/DggOYrMTzRl/",
  },
  {
    title: "Table 6",
    line: "They waited 12 minutes. Then they left.",
    href: "https://www.instagram.com/reel/Dgc9rYPTlOf/",
  },
  {
    title: "What Happens After Dinner",
    line: "The guests go home. The follow-up doesn't stop.",
    href: INSTAGRAM_PROFILE,
  },
];

export function ReelStrip() {
  return (
    <Section labelledBy="reels-heading" innerClassName="py-14 sm:py-20">
      <div className="flex flex-col justify-between gap-6 sm:flex-row sm:items-end">
        <SectionHeading
          id="reels-heading"
          eyebrow="On Instagram"
          title="From our Instagram"
        />
        <a
          href={INSTAGRAM_PROFILE}
          target="_blank"
          rel="noreferrer"
          className="text-primary inline-flex items-center gap-1.5 self-start text-sm font-medium underline-offset-4 hover:underline sm:self-auto"
        >
          Follow @tableside.menu
          <ArrowUpRight className="size-4" aria-hidden />
        </a>
      </div>
      <ul className="mt-10 grid gap-5 sm:grid-cols-3">
        {REELS.map((reel, i) => (
          <li key={reel.title}>
            <Reveal delay={i * 80} className="h-full">
              <a
                href={reel.href}
                target="_blank"
                rel="noreferrer"
                className="bg-card group flex h-full flex-col gap-4 rounded-2xl border p-6 transition-shadow hover:shadow-[var(--shadow-float)]"
              >
                <span className="bg-primary text-primary-foreground flex size-11 items-center justify-center rounded-full transition-transform group-hover:scale-105">
                  <Play className="ml-0.5 size-5 fill-current" aria-hidden />
                </span>
                <span className="text-lg font-semibold tracking-tight">
                  {reel.title}
                </span>
                <span className="text-muted-foreground text-sm">
                  {reel.line}
                </span>
                <span className="text-primary mt-auto inline-flex items-center gap-1 text-sm font-medium">
                  Watch the reel
                  <ArrowUpRight className="size-4" aria-hidden />
                </span>
              </a>
            </Reveal>
          </li>
        ))}
      </ul>
    </Section>
  );
}
