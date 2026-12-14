"use client";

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
 */
export function CartTotalTicker({ text }: { text: string }) {
  const reducedMotion = useReducedMotion();
  const chars = text.split("");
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
        return (
          <span
            key={`d-${fromRight}`}
            aria-hidden="true"
            className="relative inline-block h-[1em] w-[0.62em] overflow-hidden"
          >
            <motion.span
              className="absolute inset-x-0 top-0 flex flex-col items-center"
              initial={false}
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
