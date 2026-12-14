import { cn } from "@/lib/utils";

/**
 * The Tableside logo — the Riviera dining mark created Dec 2026 — prepared
 * from the master artwork kept in brand-source/. Variants are transparent
 * PNGs cropped from that master: the horizontal lockup (icon beside the
 * wordmark, underline dropped) for navigation, the stacked lockup for
 * authentication and branding moments, and the icon alone for compact
 * operational surfaces. The dark variant's wordmark is Porcelain artwork,
 * never a CSS filter. Placement follows the logo implementation guide:
 * horizontal in headers, stacked on login, icon in the kitchen, and a
 * small "Powered by" lockup on guest pages, where the restaurant's own
 * name always leads.
 */
const SOURCES = {
  "horizontal-light": {
    src: "/brand/logo-horizontal-light.png",
    width: 1737,
    height: 524,
  },
  "horizontal-dark": {
    src: "/brand/logo-horizontal-dark.png",
    width: 1737,
    height: 524,
  },
  "stacked-light": {
    src: "/brand/logo-stacked-light.png",
    width: 996,
    height: 851,
  },
  icon: { src: "/brand/logo-icon.png", width: 538, height: 542 },
} as const;

export type TablesideLogoVariant = keyof typeof SOURCES;

export function TablesideLogo({
  variant = "horizontal-light",
  className,
  alt = "Tableside",
}: {
  variant?: TablesideLogoVariant;
  className?: string;
  alt?: string;
}) {
  const source = SOURCES[variant];
  return (
    // eslint-disable-next-line @next/next/no-img-element -- static brand asset; next/image adds nothing
    <img
      src={source.src}
      alt={alt}
      width={source.width}
      height={source.height}
      className={cn("shrink-0", className)}
    />
  );
}
