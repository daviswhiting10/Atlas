/**
 * "Do a different workout" on Today: the plan's workouts still to do, other than up next, to start one of them instead.
 * Nothing is reordered, rescheduled or removed: the one skipped stays up next (lib/plan/schedule, the day rule), and the
 * one chosen is done like any other (its session row is made by its first saved set). Pure: no I/O.
 */
import type { PlanSchedule, ScheduledWorkout } from "./schedule";
import { inPlanOrder } from "./plan-order";

export type SwitchChoice = {
  id: string;
  name: string;
  week: number;
  /** Its place in its plan week, from 1 ("Day 3"). */
  day: number;
  /** The day the day rule draws it on, "yyyy-mm-dd" (never its stored, possibly stale, scheduled date). */
  drawnDay: string;
  deload: boolean;
  exerciseCount: number;
  estMinutes: number;
  /** The day an unfinished session for it was started, if one was. */
  unfinishedOn: string | null;
};

type Switchable = ScheduledWorkout & { name: string; deload: boolean; estMinutes: number; exercises: unknown[] };

/** Every workout still to do (PLANNED) except up next, in plan order. */
export function switchChoices<T extends Switchable>(workouts: T[], schedule: PlanSchedule<T>): SwitchChoice[] {
  const ordered = inPlanOrder(workouts);
  const dayInWeek = new Map<string, number>();
  const seen = new Map<number, number>();
  for (const w of ordered) {
    const n = (seen.get(w.week) ?? 0) + 1;
    seen.set(w.week, n);
    dayInWeek.set(w.id, n);
  }
  return ordered
    .filter((w) => w.status === "PLANNED" && w.id !== schedule.next?.id)
    .map((w) => ({
      id: w.id,
      name: w.name,
      week: w.week,
      day: dayInWeek.get(w.id) ?? 1,
      drawnDay: schedule.dayOf.get(w.id) ?? w.date.slice(0, 10),
      deload: w.deload,
      exerciseCount: w.exercises.length,
      estMinutes: w.estMinutes,
      unfinishedOn: schedule.unfinishedOn.get(w.id) ?? null,
    }));
}
