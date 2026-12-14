"use client";

import { useEffect, useRef } from "react";
import { motion, useAnimationControls, useReducedMotion } from "motion/react";

/**
 * The dock's item-count badge. When the count changes — an add landed —
 * the badge pulses once (scale 1 → 1.18 → 1 over 220 ms on the spec
 * ease), the cart acknowledgment half of the add-to-cart confirmation.
 * The first render never pulses, and reduced motion skips it entirely.
 */
export function CartCountBadge({ count }: { count: number }) {
  const controls = useAnimationControls();
  const reducedMotion = useReducedMotion();
  const previous = useRef(count);

  useEffect(() => {
    if (previous.current === count) return;
    previous.current = count;
    if (reducedMotion) return;
    void controls.start({
      scale: [1, 1.18, 1],
      transition: { duration: 0.22, ease: [0.23, 1, 0.32, 1] },
    });
  }, [count, controls, reducedMotion]);

  return (
    <motion.span
      aria-hidden="true"
      animate={controls}
      className="type-price bg-primary-foreground text-primary flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[0.8125rem]"
    >
      {count}
    </motion.span>
  );
}
