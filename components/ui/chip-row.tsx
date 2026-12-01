"use client";

import { useEffect, useRef } from "react";
import { cn } from "@/lib/utils";

export type Chip = { key: string; label: string; /** Everything in it is done: a small dot, not a second tick. */ done?: boolean; /** For a screen reader, when the label alone says too little. */ aria?: string };

/**
 * A row of chips to pick one from: the phone's way to choose a week or a day without a native menu or wheel. One tap
 * each; the selected chip is filled; a finished one has a small dot. Up to 8 chips wrap; more scroll sideways, opening on
 * the selected one. A radio group (arrow keys move within it).
 */
export function ChipRow({ label, chips, value, onPick, className }: { label: string; chips: Chip[]; value: string; onPick: (key: string) => void; className?: string }) {
  const sel = useRef<HTMLButtonElement>(null);
  const many = chips.length > 8;
  useEffect(() => {
    // Open a long row on the chosen chip (sideways only: never scrolls the page).
    const el = sel.current;
    const row = el?.parentElement;
    if (el && row && many) row.scrollLeft = Math.max(0, el.offsetLeft - row.clientWidth / 2 + el.clientWidth / 2);
  }, [value, many]);
  return (
    <div role="radiogroup" aria-label={label} className={cn("flex gap-2", many ? "-mx-4 overflow-x-auto px-4 pb-1" : "flex-wrap", className)}>
      {chips.map((c) => {
        const on = c.key === value;
        return (
          <button
            key={c.key}
            ref={on ? sel : undefined}
            type="button"
            role="radio"
            aria-checked={on}
            aria-label={c.aria ?? (c.done ? `${c.label}, done` : c.label)}
            onClick={() => !on && onPick(c.key)}
            className={cn(
              "press relative inline-flex h-11 min-w-[48px] shrink-0 touch-manipulation items-center justify-center gap-1.5 whitespace-nowrap rounded-full border px-3 text-[15px] font-medium",
              on ? "border-ink bg-dusk-selected text-dusk-selected-text" : "border-line bg-paper text-ink-soft"
            )}
          >
            {c.label}
            {c.done && <span aria-hidden className={cn("h-1.5 w-1.5 rounded-full", on ? "bg-dusk-selected-text" : "bg-signal")} />}
          </button>
        );
      })}
    </div>
  );
}
