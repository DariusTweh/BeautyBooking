"use client";

import { cn } from "./cn";

/** Pill filter row — scrolls horizontally on mobile. */
export function FilterChips({ items, value, onChange, label }: { items: string[]; value: string; onChange: (v: string) => void; label: string }) {
  return (
    <div role="tablist" aria-label={label} className="-mx-5 flex gap-2 overflow-x-auto px-5 md:mx-0 md:flex-wrap md:px-0">
      {items.map((c) => (
        <button
          key={c}
          role="tab"
          aria-selected={value === c}
          onClick={() => onChange(c)}
          className={cn(
            "shrink-0 rounded-full border px-4 py-[9px] text-sm font-medium transition-colors",
            value === c ? "border-transparent bg-inverse text-on-inverse" : "border-line bg-canvas text-ink-2 hover:text-ink",
          )}
        >
          {c}
        </button>
      ))}
    </div>
  );
}
