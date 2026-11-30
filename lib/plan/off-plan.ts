/**
 * Sessions finished on a day that are not a plan workout (a walk, a run, a lift typed into the "What did you do?" box):
 * the Plan calendar lists them under the day's plan workout. Pure: no I/O. The loader is lib/plan/off-plan-load.ts.
 */
export type OffPlanSession = {
  id: string;
  /** The athlete's calendar day it was done: "2026-11-30". */
  day: string;
  title: string;
  /** Where it opens; null when there is no page for it. */
  href: string | null;
  minutes: number | null;
  /** Logged sets (0 for a walk or a run). */
  sets: number;
};

/** "35 min · 12 sets": what the card says under the title (nothing when it has neither). */
export function offPlanFacts(s: Pick<OffPlanSession, "minutes" | "sets">): string {
  return [s.sets > 0 ? `${s.sets} ${s.sets === 1 ? "set" : "sets"}` : null, s.minutes ? `${s.minutes} min` : null].filter(Boolean).join(" · ");
}

/** The sessions grouped by day, oldest first within a day. */
export function offPlanByDay(list: OffPlanSession[]): Record<string, OffPlanSession[]> {
  const out: Record<string, OffPlanSession[]> = {};
  for (const s of list) (out[s.day] ??= []).push(s);
  return out;
}
