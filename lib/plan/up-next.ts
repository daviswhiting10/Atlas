/**
 * The Plan tab's words around the calendar: the week heading over the calendar week being shown, and the coach's cue
 * under an exercise. Pure.
 */
import type { PlanOverview } from "./overview";
import { BLOCK_WEEKS } from "./generator";

/** A plan week's phase (Foundation, Build, Peak) for a generated plan; null for any other plan. */
function phaseOf(plan: Pick<PlanOverview, "blocks">, week: number): string | null {
  return plan.blocks.length > 0 ? plan.blocks[Math.min(Math.floor((week - 1) / BLOCK_WEEKS), plan.blocks.length - 1)].name : null;
}

/**
 * The heading over the calendar week being shown (lib/plan/week-grid calendarWeek says which plan weeks it holds):
 * "Week 2 of 12 · Foundation", or "Weeks 1–2 of 12" when it holds the end of one plan week and the start of the next.
 * The phase only when the plan has phases and one phase covers what is shown. Null when nothing is drawn in it.
 */
export function weekHeading(plan: Pick<PlanOverview, "blocks" | "totalWeeks">, weeks: { first: number; last: number } | null): string | null {
  if (!weeks) return null;
  const phase = phaseOf(plan, weeks.first);
  const one = phase != null && phase === phaseOf(plan, weeks.last) ? phase : null;
  const which = weeks.first === weeks.last ? `Week ${weeks.first}` : `Weeks ${weeks.first}–${weeks.last}`;
  return [`${which} of ${plan.totalWeeks}`, one].filter(Boolean).join(" · ");
}

/** The coach's note on an exercise, as one short line for the card: the first sentence, trimmed. Nothing when empty. */
export function cueOf(note: string | null | undefined): string | null {
  const t = (note ?? "").replace(/\s+/g, " ").trim();
  if (!t) return null;
  const first = t.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? t;
  return first.length > 90 ? `${first.slice(0, 89).trimEnd()}…` : first;
}
