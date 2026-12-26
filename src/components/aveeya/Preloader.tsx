"use client";

import { Brand } from "@/components/brand";
import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef, useState } from "react";

const EASE = [0.76, 0, 0.24, 1] as const;
const KEY = "favored:aveeya-preloaded";
const DURATION = 1400; // counter 000 → 100
const HOLD = 150; // pause at 100 before lifting away

/**
 * First-visit preloader: the wordmark rises letter by letter over a hairline progress bar,
 * then the panel lifts away. Shown once per browser session; skipped for reduced motion.
 */
export function Preloader({ onDone }: { onDone: () => void }) {
  const [show, setShow] = useState(true);
  const [count, setCount] = useState(0);
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    let seen = false;
    try { seen = sessionStorage.getItem(KEY) === "1"; } catch {}
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (seen || reduce) {
      setShow(false);
      done.current();
      return;
    }
    document.documentElement.style.overflow = "hidden";
    const start = Date.now();
    let hold: number | undefined;
    const id = window.setInterval(() => {
      const p = Math.min(1, (Date.now() - start) / DURATION);
      setCount(Math.round((1 - Math.pow(1 - p, 3)) * 100));
      if (p >= 1) {
        window.clearInterval(id);
        hold = window.setTimeout(() => {
          setShow(false);
          done.current(); // hero starts revealing while the panel lifts
        }, HOLD);
      }
    }, 30);
    return () => { window.clearInterval(id); window.clearTimeout(hold); document.documentElement.style.overflow = ""; };
  }, []);

  return (
    <AnimatePresence
      onExitComplete={() => {
        try { sessionStorage.setItem(KEY, "1"); } catch {}
        document.documentElement.style.overflow = "";
      }}
    >
      {show && (
        <motion.div
          key="preloader"
          id="preloader"
          aria-hidden
          className="fixed inset-0 z-[100] flex flex-col items-center justify-center bg-subtle"
          exit={{ y: "-100%", transition: { duration: 0.85, ease: EASE } }}
        >
          <div className="flex overflow-hidden">
            <motion.div initial={{ y: "110%" }} animate={{ y: 0 }}
              transition={{ duration: 0.9, delay: 0.1, ease: EASE }}><Brand /></motion.div>
          </div>
          <div className="mt-8 h-px w-48 overflow-hidden bg-line md:w-64">
            <div className="h-full bg-line-strong transition-[width] duration-100 ease-linear" style={{ width: `${count}%` }} />
          </div>
          <motion.p className="type-overline-sm mt-4 text-ink-3" initial={{ opacity: 0 }} animate={{ opacity: 1 }} transition={{ delay: 0.4 }}>
            Independent beauty booking
          </motion.p>
          <span className="absolute bottom-6 right-6 text-[13px] tabular-nums text-ink-3 md:bottom-10 md:right-10">{String(count).padStart(3, "0")}</span>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
