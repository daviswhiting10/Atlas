/**
 * The Plan tab's week as a calendar: Monday to Sunday. Pure: no I/O.
 *
 * Where each workout is drawn is the day rule (lib/plan/schedule): up next on its own date, or on today when that has
 * passed (tomorrow once a plan workout is done today), never earlier; the workouts still to do after it with the plan's own gaps, and a done one on the day its session was really
 * logged, in the athlete's timezone (as History and Progress count it). Which slot a session fills is unchanged; only
 * where it is drawn moves. A started, unfinished session also shows on the day it was started. Skipped workouts aren't drawn.
 */
import type { PlanOverview, WorkoutSummary } from "./overview";
import { workoutKind, type ExerciseKind } from "./workout-kind";
import { planSchedule, type PlanSchedule } from "./schedule";
import type { OffPlanSession } from "./off-plan";

export type DayItem = {
  workout: WorkoutSummary;
  /** Its icon: strength, cardio or mobility (from its exercises). */
  kind: ExerciseKind;
  done: boolean;
  /** The plan's next workout (outlined). */
  upNext: boolean;
  /** A session for it was started on this day and not finished (continue it). */
  unfinished: boolean;
};

export type DayCell = {
  /** "2026-11-25". */
  date: string;
  /** 0 = Monday. */
  index: number;
  /** What is on this day, in plan order: none for an open day. */
  items: DayItem[];
  /** Sessions finished this day that are no plan workout (a walk, a lift from the prompt box). */
  extras: OffPlanSession[];
  /** The first item's icon; null on an open day. */
  kind: ExerciseKind | null;
  /** Something was finished this day, and every planned item on it is done (an off-plan session alone counts). */
  done: boolean;
  today: boolean;
  /** The plan's next workout is on this day. */
  upNext: boolean;
};

const DAY_MS = 86_400_000;
const toTime = (iso: string) => Date.UTC(+iso.slice(0, 4), +iso.slice(5, 7) - 1, +iso.slice(8, 10));
export const addDays = (iso: string, k: number) => new Date(toTime(iso) + k * DAY_MS).toISOString().slice(0, 10);
/** The Monday on or before a date. */
export function mondayOf(iso: string): string {
  const dow = (new Date(`${iso.slice(0, 10)}T12:00:00Z`).getUTCDay() + 6) % 7;
  return addDays(iso.slice(0, 10), -dow);
}

/** The day rule for the plan on `today` (lib/plan/schedule). */
export const scheduleOf = (plan: PlanOverview, today: string, timeZone: string): PlanSchedule<WorkoutSummary> => planSchedule(plan.workouts, today, timeZone);

/** Every drawn workout with its day, and each unfinished session on the day it was started (unless that is its own day). */
function placed(s: PlanSchedule<WorkoutSummary>, plan: PlanOverview): Array<{ day: string; workout: WorkoutSummary; unfinished: boolean }> {
  const out: Array<{ day: string; workout: WorkoutSummary; unfinished: boolean }> = [];
  for (const workout of plan.workouts) {
    const day = s.dayOf.get(workout.id);
    if (day == null) continue;
    const started = s.unfinishedOn.get(workout.id);
    out.push({ day, workout, unfinished: started === day });
    if (started != null && started !== day) out.push({ day: started, workout, unfinished: true });
  }
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
}

/** The seven cells of the calendar week starting `monday`; null when nothing falls in it. */
export function weekGrid(plan: PlanOverview, monday: string, today: string, timeZone: string, offPlan: OffPlanSession[] = []): { monday: string; cells: DayCell[] } | null {
  const end = addDays(monday, 7);
  const s = scheduleOf(plan, today, timeZone);
  const inWeek = placed(s, plan).filter((p) => p.day >= monday && p.day < end);
  const extrasInWeek = offPlan.filter((x) => x.day >= monday && x.day < end);
  if (inWeek.length === 0 && extrasInWeek.length === 0) return null;
  const cells: DayCell[] = Array.from({ length: 7 }, (_, i) => {
    const date = addDays(monday, i);
    const items: DayItem[] = inWeek
      .filter((p) => p.day === date)
      .map(({ workout, unfinished }) => ({ workout, kind: workoutKind(workout.exercises), done: workout.status === "LOGGED", upNext: s.next?.id === workout.id && s.dayOf.get(workout.id) === date, unfinished }));
    const extras = extrasInWeek.filter((x) => x.day === date);
    return {
      date,
      index: i,
      items,
      extras,
      kind: items[0]?.kind ?? (extras.length ? (extras[0].sets > 0 ? "strength" : "cardio") : null),
      done: (items.length > 0 || extras.length > 0) && items.every((x) => x.done),
      today: date === today,
      upNext: items.some((x) => x.upNext),
    };
  });
  return { monday, cells };
}

/** How far Prev and Next go: from the first Monday with anything on it to the last (today's week always included). */
export function weekBounds(plan: PlanOverview, today: string, timeZone: string, earliestOffPlan: string | null = null): { first: string; last: string } {
  const days = [...placed(scheduleOf(plan, today, timeZone), plan).map((p) => p.day), ...(earliestOffPlan ? [earliestOffPlan] : []), today].sort();
  return { first: mondayOf(days[0]), last: mondayOf(days[days.length - 1]) };
}

/** The week the Plan tab opens on: today's, or (when today's week has nothing) the week up next is drawn in. */
export function openingMonday(plan: PlanOverview, today: string, timeZone: string, offPlan: OffPlanSession[] = []): string {
  const mine = mondayOf(today);
  const s = scheduleOf(plan, today, timeZone);
  const upNextDay = s.next ? s.dayOf.get(s.next.id) : undefined;
  if (weekGrid(plan, mine, today, timeZone, offPlan) || !upNextDay) return mine;
  return mondayOf(upNextDay);
}

/**
 * The plan weeks over a calendar week: up next's plan week when up next is drawn in it (the same number Today shows),
 * else the first and last plan weeks among the workouts drawn in it (a plan that starts mid-week puts the end of one
 * plan week and the start of the next in one calendar week); null when none is.
 */
export function calendarWeek(plan: PlanOverview, monday: string, today: string, timeZone: string): { first: number; last: number } | null {
  const s = scheduleOf(plan, today, timeZone);
  const end = addDays(monday, 7);
  const inWeek = (id: string) => {
    const d = s.dayOf.get(id);
    return d != null && d >= monday && d < end;
  };
  if (s.next && inWeek(s.next.id)) return { first: s.currentWeek, last: s.currentWeek };
  const weeks = plan.workouts.filter((w) => inWeek(w.id)).map((w) => w.week);
  return weeks.length ? { first: Math.min(...weeks), last: Math.max(...weeks) } : null;
}

/** The cell the card opens on: today's, else the plan's next workout, else the first day with something on it. */
export function defaultDay(cells: DayCell[]): number {
  const t = cells.find((c) => c.today);
  if (t) return t.index;
  const up = cells.find((c) => c.upNext);
  if (up) return up.index;
  return cells.find((c) => c.items.length > 0 || c.extras.length > 0)?.index ?? 0;
}

/** "Nov 23 – 29", or "Nov 30 – Dec 6" across a month. */
export function weekRange(monday: string): string {
  const a = new Date(`${monday}T12:00:00Z`);
  const b = new Date(`${addDays(monday, 6)}T12:00:00Z`);
  const m = (d: Date) => d.toLocaleDateString("en-US", { month: "short", timeZone: "UTC" });
  return a.getUTCMonth() === b.getUTCMonth() ? `${m(a)} ${a.getUTCDate()} – ${b.getUTCDate()}` : `${m(a)} ${a.getUTCDate()} – ${m(b)} ${b.getUTCDate()}`;
}
