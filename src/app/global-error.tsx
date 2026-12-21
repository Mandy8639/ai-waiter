"use client";

import { useEffect } from "react";
import { reportClientError } from "@/lib/observability/report-client";
import {
  RELOAD_AT_KEY,
  isStaleBuildError,
  shouldReloadForChunkError,
} from "@/lib/reload-guard-core";

export default function GlobalError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  useEffect(() => {
    // Kept alongside the report: the console is what a developer sees with
    // the page open, and it still works with no DSN configured.
    console.error(error);
    reportClientError(error, {
      scope: "client.global-error",
      digest: error.digest,
    });

    // A chunk that failed to load almost always means this page was
    // built by an older deployment (reload-guard-core.ts): one full
    // reload lands on the current build, so do that instead of leaving
    // the dead-end screen. The cooldown in the guard keeps a genuinely
    // broken build from looping — if the error is back within a
    // minute of an automatic reload, this screen stays and Try again
    // is the way out.
    if (!isStaleBuildError(error)) return;
    let lastReloadAt: number | null = null;
    try {
      const raw = window.sessionStorage.getItem(RELOAD_AT_KEY);
      const parsed = raw ? Number(raw) : NaN;
      lastReloadAt = Number.isFinite(parsed) ? parsed : null;
    } catch {
      lastReloadAt = null;
    }
    const now = Date.now();
    if (!shouldReloadForChunkError({ lastReloadAt, now })) return;
    try {
      window.sessionStorage.setItem(RELOAD_AT_KEY, String(now));
    } catch {
      // Storage blocked: reload anyway; the cooldown just won't carry.
    }
    window.location.reload();
  }, [error]);

  return (
    <html lang="en">
      <body className="flex min-h-screen items-center justify-center px-6 py-24 antialiased">
        <main className="flex w-full max-w-md flex-col items-center gap-4 text-center">
          <p className="text-sm font-medium tracking-wide text-neutral-500 uppercase">
            Critical error
          </p>
          <h1 className="text-3xl font-semibold tracking-tight text-neutral-900">
            Something went wrong
          </h1>
          <p className="text-sm text-neutral-500">
            The application failed to load. You can try again.
          </p>
          <button
            onClick={() => retry()}
            className="mt-2 rounded-md bg-neutral-900 px-4 py-2 text-sm font-medium text-neutral-50"
          >
            Try again
          </button>
        </main>
      </body>
    </html>
  );
}
