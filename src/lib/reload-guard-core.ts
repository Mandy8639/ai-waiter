// Stale-build reload guard — pure decision logic (no browser APIs, so
// it is unit-testable; the wiring lives in components/reload-guard.tsx
// and app/global-error.tsx).
//
// Why this exists: the staff app is a long-lived webview over the live
// site, and a guest's phone can hold a page for a whole meal. When a
// new deployment replaces the old one, an already-loaded page keeps
// the old build's chunk map — the next navigation then fails to load
// its chunks and lands on the global error screen ("The application
// failed to load"), recovering only when the page is fully reloaded.
// Dec 19, 2026 shipped three production deployments in one afternoon
// and the owner's app hit exactly this on every tap.
//
// The guard has two halves, both decided here:
//  1. Version watch: the page's baked build id (NEXT_PUBLIC_BUILD_ID)
//     is compared with /api/version, which the CURRENT deployment
//     answers. A mismatch means this page is stale — reload once.
//  2. Chunk-error rescue: when a chunk load still fails (the error
//     reached the root boundary before any version check ran), reload
//     once instead of showing the dead-end screen.
// Both halves are loop-guarded: at most one automatic reload per
// target build, and a cooldown after any automatic reload, so a
// genuinely broken deployment still ends on the error screen instead
// of reloading forever.

export const RELOAD_FOR_BUILD_KEY = "tableside.reloadGuard.forBuild";
export const RELOAD_AT_KEY = "tableside.reloadGuard.at";

/** Minimum gap between two automatic reloads, whatever triggered them. */
export const RELOAD_COOLDOWN_MS = 60_000;

export interface VersionReloadInput {
  /** Build id baked into the loaded page. */
  bundleBuildId: string | null | undefined;
  /** Build id reported by the currently serving deployment. */
  serverBuildId: string | null | undefined;
  /** Build id the guard last reloaded for, if any. */
  lastReloadBuildId: string | null;
  /** Epoch ms of the last automatic reload, if any. */
  lastReloadAt: number | null;
  now: number;
}

export function shouldReloadForVersion(input: VersionReloadInput): boolean {
  const { bundleBuildId, serverBuildId } = input;
  if (!bundleBuildId || !serverBuildId) return false;
  if (bundleBuildId === serverBuildId) return false;
  // Already tried reloading onto this exact build and the page is
  // still stale (or came back stale): reloading again would loop.
  if (input.lastReloadBuildId === serverBuildId) return false;
  if (
    input.lastReloadAt !== null &&
    input.now - input.lastReloadAt < RELOAD_COOLDOWN_MS
  ) {
    return false;
  }
  return true;
}

/** True when an error looks like a failed chunk/module load. */
export function isStaleBuildError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const name = (error as { name?: unknown }).name;
  if (name === "ChunkLoadError") return true;
  const message = (error as { message?: unknown }).message;
  if (typeof message !== "string") return false;
  return (
    /loading chunk \S+ failed/i.test(message) ||
    /failed to fetch dynamically imported module/i.test(message) ||
    /importing a module script failed/i.test(message) ||
    /chunkloaderror/i.test(message)
  );
}

export interface ChunkReloadInput {
  /** Epoch ms of the last automatic reload, if any. */
  lastReloadAt: number | null;
  now: number;
}

/**
 * Whether a chunk-load error may trigger one automatic reload. The
 * cooldown is the whole guard here: if the reload already happened
 * moments ago and the error is back, the new build itself is broken
 * and the error screen (with its manual Try again) is the right end.
 */
export function shouldReloadForChunkError(input: ChunkReloadInput): boolean {
  if (input.lastReloadAt === null) return true;
  return input.now - input.lastReloadAt >= RELOAD_COOLDOWN_MS;
}
