/**
 * The day rule: which plan workout is next, which plan week the athlete is in, and on which day each workout is drawn.
 * One function feeds every screen (Today, the Plan calendar, the coach's roster, dashboard and client page, You, the MCP
 * tools), so the athlete and the coach always see the same week and the same day. Pure: no I/O. Display only: a
 * workout's scheduled date is never rewritten and a logged session never moves.
 *
 * - Up next is the first workout still to do in plan order (skipped ones are passed over). Its plan week is the week.
 * - Up next only ever moves later, never earlier. When its scheduled day has passed, it sits on today (whatever the
 *   weekday), or on tomorrow when a plan workout was already finished today. When its scheduled day is today or later
 *   (on schedule or ahead), it keeps it, and so does everything after it: the plan's own dates and days off.
 *   Every later workout still to do moves by the same number of days, keeping the gaps the plan itself has; none is
 *   ever drawn before up next's day. No rest day is invented.
 * - A finished workout is drawn on the day it was done, in the athlete's timezone. A skipped one isn't drawn.
 * - A started, unfinished session doesn't count as done and doesn't block up next: its workout keeps its place in plan
 *   order, and the session is shown as unfinished on the day it was started.
 * - In progress: a workout not yet done whose unfinished session was started today (in the athlete's timezone), whatever
 *   its place in plan order. Today offers Resume for it. One started on an earlier day is only unfinished (the calendar's
 *   Continue), never in progress. Two started today: the later one.
 * - Only plan workouts count. Sessions that aren't one (the prompt box, a walk, an import) never move anything.
 *
 * Days are "yyyy-mm-dd" strings. A scheduled date is stored as midnight UTC, so its first ten characters are its day.
 */
import { localDay } from "@/lib/athlete/sessions";
import { inPlanOrder } from "./plan-order";

export type ScheduledWorkout = {
  id: string;
  /** Its place in the plan (lib/plan/plan-order). */
  order: number;
  /** Its plan week, from its scheduled date. */
  week: number;
  /** Its scheduled day, "yyyy-mm-dd" (an ISO instant is cut to its day). */
  date: string;
  /** PLANNED, LOGGED, SKIPPED or RESCHEDULED, read from its session (lib/sessions/status). */
  status: string;
  /** When its finished session was done (an ISO instant). */
  sessionAt?: string | null;
  /** When a session for it was started and not finished (an ISO instant). */
  draftAt?: string | null;
  /** That unfinished session's stored start (lib/sessions/started-at), an ISO instant. */
  startedAt?: string | null;
};

export type PlanSchedule<T> = {
  /** The plan's next workout to do; null when the plan is finished. */
  next: T | null;
  /** The plan week of up next (the last week once the plan is finished). */
  currentWeek: number;
  totalWeeks: number;
  /** How many days the workouts still to do are drawn after their scheduled day (never negative). */
  shift: number;
  /** The plan workouts finished today, in plan order. */
  doneToday: T[];
  /** The day each workout is drawn on (skipped ones are absent). */
  dayOf: Map<string, string>;
  /** The day an unfinished session was started, by workout. */
  unfinishedOn: Map<string, string>;
  /** The workout whose unfinished session was started today (Resume), or null. */
  inProgress: T | null;
};

/** Started today in the athlete's timezone: the rule for "in progress" (Today's Resume, + Log's Continue, opening the app). */
export function startedToday(startedAt: string | Date | null | undefined, today: string, timeZone: string): boolean {
  if (!startedAt) return false;
  const d = typeof startedAt === "string" ? new Date(startedAt) : startedAt;
  return Number.isFinite(d.getTime()) && localDay(d, timeZone) === today;
}

const DAY_MS = 86_400_000;
const time = (day: string) => Date.UTC(+day.slice(0, 4), +day.slice(5, 7) - 1, +day.slice(8, 10));
const plus = (day: string, k: number) => new Date(time(day) + k * DAY_MS).toISOString().slice(0, 10);
const between = (from: string, to: string) => Math.round((time(to) - time(from)) / DAY_MS);

/** The day rule for a plan's workouts on `today` ("yyyy-mm-dd" in the athlete's timezone). `next` and `currentWeek` don't depend on the day. */
export function planSchedule<T extends ScheduledWorkout>(workouts: T[], today: string, timeZone: string): PlanSchedule<T> {
  const ordered = inPlanOrder(workouts);
  const next = ordered.find((w) => w.status === "PLANNED") ?? null;
  const totalWeeks = workouts.reduce((m, w) => Math.max(m, w.week), 1);
  const doneOn = (w: T) => (w.sessionAt ? localDay(new Date(w.sessionAt), timeZone) : w.date.slice(0, 10));
  const doneToday = ordered.filter((w) => w.status === "LOGGED" && doneOn(w) === today);

  let shift = 0;
  let floor = "";
  if (next) {
    const anchor = doneToday.length > 0 ? plus(today, 1) : today;
    shift = Math.max(0, between(next.date.slice(0, 10), anchor));
    floor = plus(next.date.slice(0, 10), shift);
  }

  const dayOf = new Map<string, string>();
  const unfinishedOn = new Map<string, string>();
  let inProgress: T | null = null;
  for (const w of workouts) {
    if (w.status === "SKIPPED") continue;
    if (w.status === "LOGGED") {
      dayOf.set(w.id, doneOn(w));
      continue;
    }
    const moved = plus(w.date.slice(0, 10), shift);
    dayOf.set(w.id, moved < floor ? floor : moved);
    if (w.draftAt) unfinishedOn.set(w.id, localDay(new Date(w.draftAt), timeZone));
    if (startedToday(w.startedAt, today, timeZone) && (!inProgress || Date.parse(w.startedAt!) > Date.parse(inProgress.startedAt!))) inProgress = w;
  }
  return { next, currentWeek: next?.week ?? totalWeeks, totalWeeks, shift, doneToday, dayOf, unfinishedOn, inProgress };
}
