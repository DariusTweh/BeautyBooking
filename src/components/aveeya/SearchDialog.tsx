"use client";

import { AnimatePresence, motion } from "motion/react";
import { useEffect, useRef } from "react";
import { ArrowUpRight, Search, X } from "lucide-react";
import Form from "next/form";

/** Aveeya search surface connected to Favored’s professional directory. */
export function SearchDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const input = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (!open) return;
    input.current?.focus();
    document.body.style.overflow = "hidden";
    return () => { document.body.style.overflow = ""; };
  }, [open]);

  return <AnimatePresence>
    {open && <motion.div className="fixed inset-0 z-[70] flex items-start justify-center px-4 pt-[10vh]"
      initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} transition={{ duration: 0.2 }}>
      <button aria-label="Close search" onClick={onClose} className="absolute inset-0 bg-inverse/30 backdrop-blur-sm" />
      <motion.div role="dialog" aria-modal="true" aria-label="Search professionals"
        onKeyDown={event => { if (event.key === "Escape") onClose(); }}
        className="relative flex max-h-[76vh] w-full max-w-[640px] flex-col overflow-hidden rounded-lg bg-canvas shadow-2xl"
        initial={{ opacity: 0, y: -12, scale: 0.98 }} animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: -8, scale: 0.98 }} transition={{ duration: 0.25, ease: [0.22, 1, 0.36, 1] }}>
        <Form action="/find" onSubmit={onClose} className="flex items-center gap-3 border-b border-line px-5 py-4">
          <Search size={18} className="text-ink-3" />
          <input ref={input} name="name" required maxLength={100} placeholder="Professional or business name"
            aria-label="Professional or business name" className="min-w-0 flex-1 bg-transparent text-[17px] placeholder:text-ink-3 focus:outline-none" />
          <button aria-label="Search"><ArrowUpRight size={18} /></button>
          <button type="button" onClick={onClose} aria-label="Close"><X size={18} /></button>
        </Form>
        <div className="px-5 py-3 text-[12px] text-ink-2">Search by name. Use the full name to find a professional outside the directory.</div>
      </motion.div>
    </motion.div>}
  </AnimatePresence>;
}
