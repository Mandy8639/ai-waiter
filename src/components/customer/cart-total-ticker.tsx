"use client";

import { useEffect, useState } from "react";
import { motion, useReducedMotion } from "motion/react";

/**
 * The cart total as a mechanical odometer: each digit is a column of
 * 0-9 that rolls to its value, so a price change reads as the total
 * ticking over rather than swapping. Non-digit characters (currency
 * symbol, decimal point) stand still. Digits are keyed from the RIGHT
 * so a total that gains or loses a digit keeps its columns aligned.
 *
 * One of the redesign's four signature motions (docs/DESIGN_SYSTEM.md).
 * Reduced motion is honoured explicitly: motion/react animations are
 * JS-driven, so the global CSS rule cannot still them — the roll's
 * duration drops to zero instead.
 *
 * Why the module-level memory: the dock unmounts on dish pages (the
 * sticky Add button owns that screen's bottom), so in the ordinary
 * menu → dish → add → back flow the ticker REMOUNTS already showing
 * the new total, and with nothing to transition from, no roll was ever
 * seen — the Phase 1 acceptance could only ever mark it PARTIAL.
 * Remembering the last total this page session showed lets a remount
 * start its columns at the previous total's digits and roll to the new
 * one, which is the moment the diner actually looks at the dock.
 */
let lastSeenTotal: string | null = null;

export function CartTotalTicker({ text }: { text: string }) {
  const reducedMotion = useReducedMotion();
  // Captured once, at mount: the total this session last displayed.
  const [startText] = useState(() => lastSeenTotal);
  useEffect(() => {
    lastSeenTotal = text;
  }, [text]);

  const chars = text.split("");
  const startChars = (startText ?? text).split("");
  const startDigitAt = (fromRight: number): number => {
    const ch = startChars[startChars.length - 1 - fromRight];
    return ch !== undefined && /\d/.test(ch) ? Number(ch) : -1;
  };

  return (
    <span
      className="inline-flex items-baseline font-mono tabular-nums"
      role="text"
      aria-label={text}
    >
      {chars.map((ch, i) => {
        const fromRight = chars.length - 1 - i;
        if (!/\d/.test(ch)) {
          return (
            <span key={`s-${fromRight}`} aria-hidden="true">
              {ch}
            </span>
          );
        }
        const digit = Number(ch);
        const startDigit = startDigitAt(fromRight);
        return (
          <span
            key={`d-${fromRight}`}
            aria-hidden="true"
            className="relative inline-block h-[1em] w-[0.62em] overflow-hidden"
          >
            <motion.span
              className="absolute inset-x-0 top-0 flex flex-col items-center"
              initial={{ y: `-${startDigit >= 0 ? startDigit : digit}em` }}
              animate={{ y: `-${digit}em` }}
              transition={{
                duration: reducedMotion ? 0 : 0.3,
                ease: [0.23, 1, 0.32, 1],
              }}
            >
              {Array.from({ length: 10 }, (_, n) => (
                <span key={n} className="h-[1em] leading-[1em]">
                  {n}
                </span>
              ))}
            </motion.span>
          </span>
        );
      })}
    </span>
  );
}
