"use client";

import { useEffect } from "react";
import {
  RELOAD_AT_KEY,
  RELOAD_FOR_BUILD_KEY,
  shouldReloadForVersion,
} from "@/lib/reload-guard-core";

/** How often a long-open page re-checks while it stays in front. */
const CHECK_INTERVAL_MS = 5 * 60_000;

function readMarker(key: string): string | null {
  try {
    return window.sessionStorage.getItem(key);
  } catch {
    return null;
  }
}

function readReloadAt(): number | null {
  const raw = readMarker(RELOAD_AT_KEY);
  if (!raw) return null;
  const parsed = Number(raw);
  return Number.isFinite(parsed) ? parsed : null;
}

/**
 * Watches for a newer deployment and reloads a stale page once,
 * before a tap can hit the stale chunk map (see reload-guard-core.ts
 * for the why and the loop guards). Checks on mount, whenever the
 * page becomes visible again — the moment a staff tablet is picked
 * back up — and every few minutes while it stays open. Any failure
 * (offline, a blocked fetch) is ignored: the check is best-effort and
 * must never disturb a working page.
 */
export function ReloadGuard() {
  useEffect(() => {
    const bundleBuildId = process.env.NEXT_PUBLIC_BUILD_ID;
    if (!bundleBuildId) return;

    let cancelled = false;

    async function check() {
      let serverBuildId: string | null = null;
      try {
        const res = await fetch("/api/version", { cache: "no-store" });
        if (!res.ok) return;
        const body = (await res.json()) as { buildId?: unknown };
        serverBuildId = typeof body.buildId === "string" ? body.buildId : null;
      } catch {
        return;
      }
      if (cancelled || !serverBuildId) return;

      const now = Date.now();
      const reload = shouldReloadForVersion({
        bundleBuildId,
        serverBuildId,
        lastReloadBuildId: readMarker(RELOAD_FOR_BUILD_KEY),
        lastReloadAt: readReloadAt(),
        now,
      });
      if (!reload) return;

      try {
        window.sessionStorage.setItem(RELOAD_FOR_BUILD_KEY, serverBuildId);
        window.sessionStorage.setItem(RELOAD_AT_KEY, String(now));
      } catch {
        // Storage blocked (private mode): reload anyway — the version
        // check will simply run again on the fresh page, where the
        // ids match and nothing more happens.
      }
      window.location.reload();
    }

    void check();
    const onVisibility = () => {
      if (document.visibilityState === "visible") void check();
    };
    document.addEventListener("visibilitychange", onVisibility);
    const timer = window.setInterval(() => void check(), CHECK_INTERVAL_MS);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", onVisibility);
      window.clearInterval(timer);
    };
  }, []);

  return null;
}
