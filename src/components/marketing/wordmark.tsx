import { TablesideLogo } from "@/components/brand/tableside-logo";
import { cn } from "@/lib/utils";

/**
 * The Tableside lockup for the marketing shell: the Riviera dining mark
 * beside the wordmark. The dark surfaces (the footer) take the Porcelain
 * variant — separate artwork, never a filter.
 */
export function Wordmark({ className }: { className?: string }) {
  return (
    <span className={cn("flex items-center", className)}>
      <TablesideLogo
        variant="horizontal-light"
        className="h-9 w-auto sm:h-10 dark:hidden"
      />
      <TablesideLogo
        variant="horizontal-dark"
        className="hidden h-9 w-auto sm:h-10 dark:block"
      />
    </span>
  );
}
