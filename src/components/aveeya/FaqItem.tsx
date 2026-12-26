"use client";

import { useId, useState } from "react";
import { Minus, Plus } from "lucide-react";
import { cn } from "./cn";

/** Mirrors Figma "FAQ Item" (State Open/Closed · props Question, Answer). Accessible disclosure pattern. */
export function FaqItem({ question, answer, defaultOpen = false, last = false }: { question: string; answer: string; defaultOpen?: boolean; last?: boolean }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  return (
    <div className={cn("border-t border-line", last && "border-b")}>
      <h3>
        <button
          type="button"
          aria-expanded={open}
          aria-controls={id}
          onClick={() => setOpen((v) => !v)}
          className="flex w-full items-center justify-between gap-4 py-[22px] text-left lg:py-6"
        >
          <span className={cn("text-[17px] leading-6 tracking-[-0.005em] lg:text-[19px] lg:leading-7", open ? "font-normal" : "font-light")}>{question}</span>
          {open ? <Minus size={18} className="shrink-0" /> : <Plus size={18} className="shrink-0" />}
        </button>
      </h3>
      <div id={id} role="region" hidden={!open} className="pb-6 pr-10">
        <p className="max-w-[640px] text-[15px] leading-6 text-ink-2">{answer}</p>
      </div>
    </div>
  );
}
