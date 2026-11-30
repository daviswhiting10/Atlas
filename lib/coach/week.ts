/**
 * How a client's plan week is going: workouts done of those planned in the plan week of up next (the day rule,
 * lib/plan/schedule: the same week the athlete sees on Today and the Plan calendar). Skipped workouts aren't planned.
 * Null when the plan hasn't started or every workout is done. Pure: no I/O.
 */

import { DAY_MS, iso, localDay, weekOf } from "@/lib/athlete/sessions";
import { planSchedule } from "@/lib/plan/schedule";

export type WeekWorkout = { id: string; order: number; scheduledDate: Date; status: string; done: boolean };
export type WeekCount = { done: number; planned: number; week: number };

/** The plan's workouts with their plan week, read the way the day rule reads them (done comes from the session). */
function inWeeks<T extends WeekWorkout>(startDate: Date, workouts: T[]) {
  const start = startDate.getTime();
  return workouts.map((w) => ({ w, id: w.id, order: w.order, date: iso(w.scheduledDate), week: weekOf(w.scheduledDate.getTime(), start), status: w.done ? "LOGGED" : w.status === "LOGGED" ? "PLANNED" : w.status }));
}

function current<T extends WeekWorkout>(startDate: Date, workouts: T[], now: Date) {
  if (now.getTime() < startDate.getTime() - DAY_MS / 2) return null; // not started
  const rows = inWeeks(startDate, workouts);
  const s = planSchedule(rows, localDay(now, "UTC"), "UTC");
  if (!s.next) return null; // every workout done
  const mine = rows.filter((r) => r.status !== "SKIPPED" && r.week === s.currentWeek);
  return mine.length === 0 ? null : { week: s.currentWeek, mine };
}

export function weekCount(startDate: Date, workouts: WeekWorkout[], now: Date = new Date()): WeekCount | null {
  const c = current(startDate, workouts, now);
  return c && { done: c.mine.filter((r) => r.w.done).length, planned: c.mine.length, week: c.week };
}

export type WeekChip = { name: string; date: string; done: boolean };

/** The plan's current week as chips: each planned workout and whether it's done, in date order (skipped ones left out). */
export function weekChips(startDate: Date, workouts: Array<WeekWorkout & { name: string }>, now: Date = new Date()): (WeekCount & { chips: WeekChip[] }) | null {
  const c = current(startDate, workouts, now);
  if (!c) return null;
  const chips = c.mine
    .sort((a, b) => a.w.scheduledDate.getTime() - b.w.scheduledDate.getTime() || a.order - b.order)
    .map((r) => ({ name: r.w.name, date: r.date, done: r.w.done }));
  return { done: c.mine.filter((r) => r.w.done).length, planned: c.mine.length, week: c.week, chips };
}

type SeriesPoint = { date: string; e1rm: number | null; reps: number; deload: boolean };
export type MainLift = { name: string; loaded: boolean; /** Oldest first, at most the last eight counted sessions. */ values: number[]; latest: number; /** Latest minus first (estimated max in lb, or reps). */ delta: number };

/**
 * The main lifts' lines: for each lift the plan leads its workouts with, its estimated max (reps for bodyweight work)
 * over their counted sessions. Lighter weeks are left out (they are expected to dip), and a lift needs two sessions.
 * In the order the plan lists them, at most `max`.
 */
export function mainLifts(exercises: Array<{ exerciseId: string; name: string; loaded: boolean; series: SeriesPoint[] }>, mainIds: string[], max = 4): MainLift[] {
  const out: MainLift[] = [];
  for (const id of mainIds) {
    const e = exercises.find((x) => x.exerciseId === id);
    if (!e) continue;
    const all = e.series.filter((p) => !p.deload).map((p) => (e.loaded ? p.e1rm : p.reps)).filter((v): v is number => v != null && v > 0).map((v) => Math.round(v));
    if (all.length < 2) continue;
    out.push({ name: e.name, loaded: e.loaded, values: all.slice(-8), latest: all[all.length - 1], delta: all[all.length - 1] - all[0] });
    if (out.length === max) break;
  }
  return out;
}
