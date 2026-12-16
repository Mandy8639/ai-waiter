"use client";

import { useEffect } from "react";
import { isNativeApp } from "./native-push";

/**
 * Lifts the store apps' launch cover once the page underneath is real.
 *
 * The native config (capacitor.config.ts) holds the launch screen — the
 * Tableside mark on cream — over the web view instead of letting it lift
 * on its own: a cold open loads the live site remotely, and what used to
 * show in between was a blank cream web view for most of the wait. This
 * runs when the root layout mounts, which is to say once the first
 * screen has rendered and hydrated (the kitchen board, or its loading
 * shape, or the sign-in page if the session is gone), and only then
 * hides the cover — splash, then content, never blank.
 *
 * In a browser it does nothing, and the plugin code is loaded on demand
 * so browsers never download it. An older app build has no plugin wired
 * natively; its launch screen is the OS one, which lifts by itself, and
 * the failed hide call is ignored.
 */
export function SplashDismisser() {
  useEffect(() => {
    if (!isNativeApp()) return;
    let cancelled = false;
    let secondFrame = 0;
    // Two frames: the first asks for a paint of what's mounted, the
    // second runs once that paint has been presented — hiding earlier
    // could still catch the web view mid-draw.
    const firstFrame = requestAnimationFrame(() => {
      secondFrame = requestAnimationFrame(() => {
        if (cancelled) return;
        void (async () => {
          try {
            const { SplashScreen } = await import("@capacitor/splash-screen");
            await SplashScreen.hide();
          } catch {
            // No plugin in this build (see above); nothing to hide.
          }
        })();
      });
    });
    return () => {
      cancelled = true;
      cancelAnimationFrame(firstFrame);
      if (secondFrame) cancelAnimationFrame(secondFrame);
    };
  }, []);
  return null;
}
