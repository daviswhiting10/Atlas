"use client";

import { useState } from "react";
import { createPortal } from "react-dom";
import { ChevronRight, X } from "lucide-react";
import { PendingLink } from "@/components/nav/PendingLink";
import { SheetLock } from "@/components/ui/sheet-lock";
import { useEscape } from "@/hooks/use-escape";
import { cn } from "@/lib/utils";

/** One workout still to do, for the sheet (plain data: the page works these out from the plan and the day rule). */
export type SwitchRow = {
  id: string;
  /** Its plan week. */
  week: number;
  /** "Day 3": its place in its week. */
  dayLabel: string;
  name: string;
  /** The day it is drawn on, "yyyy-mm-dd". */
  drawnDay: string;
  /** The workout Today is showing now (it stays up next if another is done instead). */
  isUpNext: boolean;
  lighterWeek: boolean;
  /** A session for it was started and not finished. */
  unfinished: boolean;
  /** Where tapping it goes (the logger, which starts it). */
  href: string;
};

const dayText = (iso: string) => new Date(`${iso}T12:00:00Z`).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric", timeZone: "UTC" });

/** The rows grouped by plan week, in the order given. */
export function byWeek(rows: SwitchRow[]): Array<{ week: number; rows: SwitchRow[] }> {
  const out: Array<{ week: number; rows: SwitchRow[] }> = [];
  for (const r of rows) {
    const last = out[out.length - 1];
    if (last && last.week === r.week) last.rows.push(r);
    else out.push({ week: r.week, rows: [r] });
  }
  return out;
}

const pill = "inline-flex h-6 items-center rounded-full border px-2.5 text-[14px] font-semibold leading-none";

/**
 * "Do a different workout", under Start on Today: a sheet of the plan's workouts still to do. Tap one to start it. The one
 * skipped stays up next and nothing is reordered or removed. Nothing here fetches or saves; each row is a link.
 */
export function DifferentWorkout({ rows, label = "Do a different workout", className }: { rows: SwitchRow[]; label?: string; className?: string }) {
  const [open, setOpen] = useState(false);
  useEscape(open, () => setOpen(false));
  if (rows.length === 0) return null;
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} aria-haspopup="dialog" className={cn("press flex min-h-11 w-full items-center justify-center text-[15px] text-ink-soft hover:text-ink sm:max-w-sm", className)}>
        {label}
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <div className="fade-in fixed inset-0 z-50 flex items-end justify-center bg-night/40 backdrop-blur-sm sm:items-center" onClick={() => setOpen(false)}>
            <SheetLock />
            <div
              role="dialog"
              aria-modal="true"
              aria-label={label}
              onClick={(e) => e.stopPropagation()}
              className="sheet-up flex max-h-[85vh] w-full max-w-md flex-col rounded-t-[28px] bg-bone px-4 pt-4 sm:rounded-[28px]"
              style={{ paddingBottom: "calc(env(safe-area-inset-bottom, 0px) + 16px)" }}
            >
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="font-body text-[16px] font-semibold text-ink">{label}</h2>
                  <p className="mt-0.5 text-[14px] text-ink-mute">Pick one to start it. What you skip stays up next.</p>
                </div>
                <button type="button" onClick={() => setOpen(false)} aria-label="Close" className="press -mr-2 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-full text-ink-soft">
                  <X className="h-5 w-5" />
                </button>
              </div>
              <div className="mt-2 min-h-0 flex-1 overflow-y-auto overscroll-contain">
                {byWeek(rows).map((g) => (
                  <section key={g.week} className="mb-3">
                    <h3 className="font-body text-[14px] font-semibold text-ink-mute">Week {g.week}</h3>
                    <ul className="mt-1 divide-y divide-line border-y border-line">
                      {g.rows.map((r) => (
                        <li key={r.id}>
                          <PendingLink href={r.href} pending="Starting…" className="press flex min-h-[64px] items-center justify-between gap-3 py-2.5">
                            <span className="min-w-0">
                              <span className="line-clamp-2 break-words text-[16px] font-semibold text-ink">{r.name}</span>
                              <span className="tnum mt-0.5 block text-[14px] text-ink-mute">
                                {r.dayLabel} · {dayText(r.drawnDay)}
                              </span>
                              {(r.isUpNext || r.unfinished || r.lighterWeek) && (
                                <span className="mt-1.5 flex flex-wrap gap-1.5">
                                  {r.isUpNext && <span className={cn(pill, "border-signal/50 text-signal")}>Up next</span>}
                                  {r.unfinished && <span className={cn(pill, "border-line-strong text-ink-soft")}>Started, not finished</span>}
                                  {r.lighterWeek && <span className={cn(pill, "border-line text-ink-mute")}>Lighter week</span>}
                                </span>
                              )}
                            </span>
                            <ChevronRight aria-hidden className="h-5 w-5 shrink-0 text-ink-mute" />
                          </PendingLink>
                        </li>
                      ))}
                    </ul>
                  </section>
                ))}
              </div>
            </div>
          </div>,
          document.body
        )}
    </>
  );
}
