"use client";

import { motion } from "motion/react";
import { useReducedMotion } from "./useReducedMotion";
import { useReady } from "./MotionProvider";

export const EASE_OUT = [0.22, 1, 0.36, 1] as const;

/**
 * Fade + rise + soft blur when the element scrolls into view (once).
 * `onLoad` = play right after the preloader instead (use for above-the-fold content).
 */
export function Reveal({
  children,
  delay = 0,
  y = 28,
  className,
  amount = 0.15,
  onLoad = false,
}: {
  children: React.ReactNode;
  delay?: number;
  y?: number;
  className?: string;
  amount?: number;
  onLoad?: boolean;
}) {
  const reduce = useReducedMotion();
  const ready = useReady();
  if (reduce) return <div className={className}>{children}</div>;
  const hidden = { opacity: 0, y, filter: "blur(6px)" };
  const shown = { opacity: 1, y: 0, filter: "blur(0px)" };
  return (
    <motion.div
      data-motion
      className={className}
      initial={hidden}
      {...(onLoad ? { animate: ready ? shown : hidden } : { whileInView: shown, viewport: { once: true, amount } })}
      transition={{ duration: 0.9, delay, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}

/** Image wrapper: gentle scale-down + fade as it enters the viewport. Children should fill the box. */
export function RevealImage({ children, className, delay = 0, onLoad = false }: { children: React.ReactNode; className?: string; delay?: number; onLoad?: boolean }) {
  const reduce = useReducedMotion();
  const ready = useReady();
  if (reduce) return <div className={className}>{children}</div>;
  const hidden = { opacity: 0, scale: 1.08 };
  const shown = { opacity: 1, scale: 1 };
  return (
    <motion.div
      data-motion
      className={className}
      initial={hidden}
      {...(onLoad ? { animate: ready ? shown : hidden } : { whileInView: shown, viewport: { once: true, amount: 0.2 } })}
      transition={{ duration: 1.4, delay, ease: EASE_OUT }}
    >
      {children}
    </motion.div>
  );
}
