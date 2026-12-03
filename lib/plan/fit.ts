/**
 * A generated day trimmed to the session length the person chose: "60 minutes means 60 minutes". Measured by the one
 * estimate every screen shows (sessionMinutes), so the number on the day is the number it was fitted to. Pure: no I/O.
 *
 * Trim order, one step at a time until the day fits:
 *  1. accessory sets (anything that isn't a main lift), last exercise first, down to 2 each;
 *  2. accessory exercises, last first;
 *  3. main-lift sets, the lift with the most first (3-3-3, not 4-2-2), down to 2 each;
 *  4. the core exercise (kept this long for docs/plan-design-rules.md, rule B);
 *  5. main lifts after the first;
 *  6. a timed exercise's time (a run longer than the session), a minute at a time.
 */
import type { PlanWeek } from "@/lib/programs/sheet-plan";
import { COOLDOWN, WARMUP } from "@/lib/workouts/structure";
import { sessionMinutes } from "./prescription";
import { isCoreName } from "./rules";

export type FitExercise = {
  role: "main" | "secondary" | "accessory";
  sets: number;
  unit: "reps" | "secs";
  repMin: number;
  repMax: number;
  restSeconds: number | null;
};

export type FitOptions<T> = {
  /** How long the day runs at its longest (the generator passes its heaviest week). Default: the day as given. */
  measure?: (xs: T[]) => number;
  /** Core work: kept until the main lifts are at their floor (docs/plan-design-rules.md, rule B). */
  core?: (x: T) => boolean;
  /** The day's main lifts. Default: role "main". */
  main?: (x: T) => boolean;
};

export const SETS_FLOOR = 2;

/** The day's minutes as shown: each exercise's sets, by the shared estimate. */
export const dayMinutes = (exercises: FitExercise[]): number =>
  sessionMinutes(exercises.map((e) => Array.from({ length: e.sets }, () => ({ unit: e.unit, repMin: e.repMin, repMax: e.repMax, restSeconds: e.restSeconds }))));

const lastIndex = <T,>(xs: T[], ok: (x: T) => boolean) => {
  for (let i = xs.length - 1; i >= 0; i--) if (ok(xs[i])) return i;
  return -1;
};

/** The exercise with the most sets above the floor (the later one on a tie). */
const mostSets = <T extends FitExercise,>(xs: T[], ok: (x: T) => boolean) => {
  let at = -1;
  xs.forEach((e, i) => {
    if (ok(e) && e.sets > SETS_FLOOR && (at < 0 || e.sets >= xs[at].sets)) at = i;
  });
  return at;
};

/** One trim, or null when nothing is left to trim. */
function trimOnce<T extends FitExercise>(xs: T[], core: (x: T) => boolean, main: (x: T) => boolean): T[] | null {
  const other = (e: T) => !main(e);
  const set = (i: number, patch: Partial<FitExercise>) => xs.map((e, j) => (j === i ? { ...e, ...patch } : e));
  let i = lastIndex(xs, (e) => other(e) && e.sets > SETS_FLOOR);
  if (i >= 0) return set(i, { sets: xs[i].sets - 1 });
  const drop = (k: number) => xs.filter((_, j) => j !== k);
  i = lastIndex(xs, (e) => other(e) && !core(e));
  if (i >= 0 && xs.length > 1) return drop(i);
  i = mostSets(xs, (e) => !other(e));
  if (i >= 0) return set(i, { sets: xs[i].sets - 1 });
  i = lastIndex(xs, other);
  if (i >= 0 && xs.length > 1) return drop(i);
  if (xs.length > 1) return xs.slice(0, -1);
  // One exercise left: shorten its time (a long run), never below 5 minutes.
  const e = xs[0];
  if (e?.unit === "secs" && e.repMax > 300) {
    const repMax = Math.max(300, Math.ceil(e.repMax / 60) * 60 - 60);
    return [{ ...e, repMax, repMin: Math.min(e.repMin, repMax) }];
  }
  return null;
}

/** The day with as little trimmed as it takes to fit `minutes`. A day that already fits comes back unchanged. */
export function fitDay<T extends FitExercise>(exercises: T[], minutes: number, { measure = dayMinutes, core = () => false, main = (x) => x.role === "main" }: FitOptions<T> = {}): T[] {
  let xs = exercises;
  while (measure(xs) > minutes) {
    const next = trimOnce(xs, core, main);
    if (!next) break;
    xs = next;
  }
  return xs;
}

/**
 * An AI-written plan (lib/plan/custom-plan saveOutline), read into weeks, with every day fitted the same way. The day's
 * main work: its first exercise after any warm-up, and any run, ride or other timed piece of 10 minutes or more (the run
 * is the session). Each week is fitted on its own, since the AI writes each week's prescription.
 */
export function fitWeeks(weeks: PlanWeek[], minutes: number): PlanWeek[] {
  return weeks.map((w) => ({
    ...w,
    days: w.days.map((d) => {
      const work = (e: (typeof d.entries)[number]) => e.section !== WARMUP && e.section !== COOLDOWN;
      const first = d.entries.find(work) ?? d.entries[0];
      const items = d.entries.map((e) => ({
        e,
        role: e === first || (work(e) && e.rx.unit === "secs" && e.rx.repMax >= 600) ? ("main" as const) : ("accessory" as const),
        sets: e.rx.sets,
        unit: e.rx.unit,
        repMin: e.rx.repMin,
        repMax: e.rx.repMax,
        restSeconds: e.rest ?? null,
      }));
      const fitted = fitDay(items, minutes, { core: (x) => isCoreName(x.e.exercise) });
      return { ...d, entries: fitted.map(({ e, sets, repMin, repMax }) => ({ ...e, rx: { ...e.rx, sets, repMin, repMax } })) };
    }),
  }));
}
