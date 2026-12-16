"use client";

import { useEffect } from "react";
import { isNativeApp } from "./native-push";

/**
 * Runs the store apps' launch sequence to its end.
 *
 * The native config (capacitor.config.ts) holds the launch screen — the
 * Tableside mark on cream — over the web view instead of letting it lift
 * on its own: a cold open loads the live site remotely, and what used to
 * show in between was a blank cream web view for most of the wait. This
 * runs when the root layout mounts, which is to say once the first
 * screen has rendered and hydrated underneath.
 *
 * With a launch cover on the page (the app always has one — see
 * src/components/brand/launch-cover.tsx), the sequence is: lift the
 * native splash and start the cover's entrance in the same frame, let
 * the beat play (about a second), then fade the cover out over the
 * ready screen. The cover never adds a wait of its own beyond that
 * beat, and if the load underneath is somehow slower than the beat, the
 * screen it reveals is the board's loading shape. Without a cover —
 * an older page shape, or a build where the cover didn't render — the
 * splash is simply lifted as before. A six-second lifeline here, and a
 * twelve-second one in the cover's own styles, make sure neither the
 * splash nor the cover can be left standing over the app.
 *
 * In a browser none of this runs, and the plugin code is loaded on
 * demand so browsers never download it. An older app build has no
 * plugin wired natively; its launch screen is the OS one, which lifts
 * by itself, and the failed hide call is ignored.
 */
export function SplashDismisser() {
  useEffect(() => {
    let cancelled = false;
    const timers: number[] = [];
    const later = (fn: () => void, ms: number) => {
      timers.push(window.setTimeout(fn, ms));
    };

    const hideNativeSplash = async () => {
      if (!isNativeApp()) return;
      try {
        const { SplashScreen } = await import("@capacitor/splash-screen");
        await SplashScreen.hide();
      } catch {
        // No plugin in this build (see above); nothing to hide.
      }
    };

    const cover = document.getElementById("launch-cover");
    if (!cover) {
      // Two frames, as before: the first asks for a paint of what's
      // mounted, the second runs once that paint has been presented —
      // hiding earlier could still catch the web view mid-draw.
      let secondFrame = 0;
      const firstFrame = requestAnimationFrame(() => {
        secondFrame = requestAnimationFrame(() => {
          if (!cancelled) void hideNativeSplash();
        });
      });
      return () => {
        cancelled = true;
        cancelAnimationFrame(firstFrame);
        if (secondFrame) cancelAnimationFrame(secondFrame);
      };
    }

    let dismissed = false;
    const dismiss = () => {
      if (dismissed) return;
      dismissed = true;
      cover.classList.add("dismiss");
      later(() => cover.remove(), 280);
    };

    let innerFrame = 0;
    const outerFrame = requestAnimationFrame(() => {
      innerFrame = requestAnimationFrame(() => {
        if (cancelled) return;
        // Reveal and start the beat in the same frame: the splash lifts
        // onto a cover whose entrance begins now, not one that has
        // already played out underneath it.
        cover.classList.add("play");
        void hideNativeSplash();
        // The entrance composes at ~0.9s; the fade follows at 1.05s.
        later(dismiss, 1050);
      });
    });
    later(dismiss, 6000);

    return () => {
      cancelled = true;
      cancelAnimationFrame(outerFrame);
      if (innerFrame) cancelAnimationFrame(innerFrame);
      for (const timer of timers) window.clearTimeout(timer);
    };
  }, []);
  return null;
}
