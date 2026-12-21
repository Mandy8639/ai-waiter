export const dynamic = "force-dynamic";

/**
 * The build id of the deployment answering right now. An already-open
 * page compares it with the id baked into its own bundle
 * (src/components/reload-guard.tsx): a mismatch means the page was
 * built by an older deployment and its chunk map is stale, so it
 * reloads itself before a tap can fail. Never cached — a cached
 * answer would defeat the check.
 */
export function GET() {
  return Response.json(
    { buildId: process.env.NEXT_PUBLIC_BUILD_ID ?? "unknown" },
    { headers: { "Cache-Control": "no-store" } },
  );
}
