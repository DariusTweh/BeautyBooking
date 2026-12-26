"use client";

import { motion } from "motion/react";
import { useReducedMotion } from "./useReducedMotion";
import { Fragment } from "react";
import { useReady } from "./MotionProvider";
import { EASE_OUT } from "./Reveal";

/**
 * Headline that reveals word by word (rise + blur). Supports "\n" line breaks.
 * `onLoad` = animate after the preloader instead of on scroll.
 */
export function SplitText({ text, className, as = "h1", delay = 0, onLoad = false }: { text: string; className?: string; as?: "h1" | "h2" | "p"; delay?: number; onLoad?: boolean }) {
  const reduce = useReducedMotion();
  const ready = useReady();
  const Tag = motion[as];
  if (reduce) {
    const Plain = as;
    return <Plain className={className}>{text.split("\n").map((l, i) => <Fragment key={i}>{i > 0 && <br />}{l}</Fragment>)}</Plain>;
  }
  let n = 0;
  const lines = text.split("\n");
  const variants = { hidden: {}, show: { transition: { staggerChildren: 0.06, delayChildren: delay } } };
  return (
    <Tag
      className={className}
      aria-label={text.replace(/\n/g, " ")}
      variants={variants}
      initial="hidden"
      {...(onLoad ? { animate: ready ? "show" : "hidden" } : { whileInView: "show", viewport: { once: true, amount: 0.4 } })}
    >
      {lines.map((line, li) => (
        <Fragment key={li}>
          {li > 0 && <br />}
          {line.split(" ").map((w, wi) => (
            <span key={`${li}-${wi}-${n++}`} aria-hidden className="inline-block overflow-hidden pb-[0.08em] align-top">
              <motion.span
                data-motion
                className="inline-block"
                variants={{ hidden: { y: "100%", opacity: 0, filter: "blur(6px)" }, show: { y: 0, opacity: 1, filter: "blur(0px)", transition: { duration: 0.9, ease: EASE_OUT } } }}
              >
                {w}
                {wi < line.split(" ").length - 1 ? " " : ""}
              </motion.span>
            </span>
          ))}
        </Fragment>
      ))}
    </Tag>
  );
}
