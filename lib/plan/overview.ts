/**
 * The plan as every screen shows it: athlete Today and Plan, and the coach's
 * editor and client pages. One read model, so a coach and their client are
 * always looking at the same thing.
 *
 * Scope is passed in explicitly; this module knows nothing about sessions.
 */

import { prescriptionLabels, type PrescribedSet } from "./prescription";
import { planSchedule } from "./schedule";
import { readWeekNotes, type WeekNote } from "./week-notes";
import { prisma } from "@/lib/db/client";
import { planWorkoutStatus } from "@/lib/sessions/status";
import { STARTED_AT_SELECT, startedAtOf } from "@/lib/sessions/started-at";
import { displayName } from "./catalog";
import { durationRange } from "@/lib/sessions/duration";
import { generatePlan, normalizePrefs, type Prefs } from "./generator";
import { isLighterWeek, lighterWeeksOn } from "./lighter";
import { localDay, weekOf } from "@/lib/athlete/sessions";
import { noteHistory, type SessionNote } from "./note-history";
import { pictureFor, type Picture } from "@/lib/exercises/pictures";
import { exerciseKind, type ExerciseKind } from "./workout-kind";
import { mediaPictures } from "@/lib/exercises/media";

const iso = (d: Date) => d.toISOString().slice(0, 10);

type RawSet = PrescribedSet;

export type WorkoutStatus = "PLANNED" | "LOGGED" | "SKIPPED" | "RESCHEDULED";

export type WorkoutSummary = {
  id: string;
  /** The finished session, when there is one (what a delete removes). */
  logId?: string | null;
  /** When the finished session was logged (its own date, an ISO instant): the Plan calendar draws a done workout on this day in the athlete's timezone. */
  sessionAt?: string | null;
  /** When a session for it was started and not finished (an ISO instant): the Plan calendar shows it as unfinished on that day. */
  draftAt?: string | null;
  /** That unfinished session's stored start (lib/sessions/started-at): Today's Resume runs from it. */
  startedAt?: string | null;
  /** Sets ticked in that unfinished session. */
  setsDone?: number;
  name: string;
  /** Its place in the plan (lib/plan/plan-order). */
  order: number;
  week: number;
  date: string;
  status: WorkoutStatus;
  /** A note written by the athlete or their coach. */
  note: string | null;
  /** Notes from past sessions of this workout (same name, this week or earlier), newest first. */
  history: SessionNote[];
  /** One of the plan's lighter weeks. */
  deload: boolean;
  estMinutes: number;
  exercises: Array<{
    aweId: string;
    exerciseId: string;
    slug: string;
    name: string;
    sets: number;
    /** Display form of the rep range, e.g. "8–12" or "30–60s". */
    reps: string;
    repMin: number;
    repMax: number;
    unit: "reps" | "secs";
    /** A target weight written into the plan, if there is one. */
    weight: number | null;
    /** The weight as written across the sets ("95–115 lb"), the RPE ("7–9"), the rest ("2:00") and the coach's note on the exercise. */
    weightLabel?: string | null;
    rpe?: string | null;
    rest?: string | null;
    note?: string | null;
    /** What the movement looks like, when the library has it. */
    picture: Picture | null;
    /** Strength, cardio or mobility (lib/plan/workout-kind): what the Plan week grid's icon says. */
    kind?: ExerciseKind;
    /** Warm-up, block or cool-down, as stored (read with lib/workouts/structure). */
    section: string | null;
  }>;
};

export type PlanOverview = {
  id: string;
  name: string;
  status: "ACTIVE" | "PAUSED" | "COMPLETED" | "CANCELED";
  startDate: string;
  totalWeeks: number;
  currentWeek: number;
  /** Built by the plan generator (as opposed to written by hand in the old builder). */
  generated: boolean;
  /** Whether the last week of every 4-week block is lighter. */
  lighterWeeks: boolean;
  /** The preferences the plan was generated from, when it was. */
  prefs: Prefs | null;
  /** The goal in the words it was given. */
  goalText: string | null;
  /** Free notes on the plan as a whole. */
  note: string | null;
  /** Notes pinned to single weeks (lib/plan/week-notes): Today shows the current week's, Plan shows the rest. */
  weekNotes: WeekNote[];
  blocks: Array<{ name: string; weeks: number; focus: string }>;
  rationale: string[];
  workouts: WorkoutSummary[];
  nextUp: WorkoutSummary | null;
  done: number;
  /** The next prescription for each exercise — used to project chart targets. */
  rx: Record<string, { repMin: number; repMax: number; unit: "reps" | "secs"; deload: boolean }>;
};

export function repLabel(sets: RawSet[]): string {
  const s = sets[0];
  if (!s) return "";
  const range = s.repMin === s.repMax ? `${s.repMax}` : `${s.repMin}–${s.repMax}`;
  if (s.unit !== "secs") return range;
  // A time reads as minutes and seconds: "15 min", "45 sec", "1:30 min".
  const lo = s.repMin ?? 0;
  return durationRange(lo, s.repMax ?? lo);
}

function estimate(exercises: Array<{ prescribedSets: unknown }>): number {
  const seconds = exercises.reduce((sum, e) => {
    const sets = (e.prescribedSets as RawSet[]) ?? [];
    return sum + sets.reduce((t, s) => t + 40 + (s.restSeconds ?? 60), 60);
  }, 300);
  return Math.max(10, Math.round(seconds / 300) * 5);
}

/** The generator preferences stored with a program, if it was generated. */
export function storedPrefs(goalTags: unknown): Prefs | null {
  const raw = (goalTags as { prefs?: unknown } | null)?.prefs;
  return raw && typeof raw === "object" ? normalizePrefs(raw) : null;
}

export async function loadPlanOverview({
  clientId,
  workspaceId,
  assignmentId,
  fallbackPrefs = null,
}: {
  clientId: string;
  workspaceId: string;
  /** A specific plan (a coach's draft, say). Defaults to the client's active plan. */
  assignmentId?: string;
  /** Preferences to assume for plans generated before they were stored with the program. */
  fallbackPrefs?: Prefs | null;
}): Promise<PlanOverview | null> {
  const assignment = await prisma.programAssignment.findFirst({
    // One joined query instead of a chain of them (assignment, workouts, logs, exercises, one after another): Today, Plan
    // and Progress all wait on this read.
    relationLoadStrategy: "join",
    where: assignmentId ? { id: assignmentId, clientId, workspaceId } : { clientId, workspaceId, status: "ACTIVE" },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      name: true,
      status: true,
      startDate: true,
      goalText: true,
      notes: true,
      lighterWeeks: true,
      weekNotes: true,
      sourceProgram: { select: { goalTags: true, isTemplate: true } },
      assignedWorkouts: {
        // By date: `order` is the day within its week (each week of an imported plan starts again at 1), so it only breaks ties.
        orderBy: [{ scheduledDate: "asc" }, { order: "asc" }],
        select: {
          id: true,
          name: true,
          scheduledDate: true,
          order: true,
          status: true,
          workoutLog: { select: { id: true, completedAt: true, date: true, clientNotes: true, ...STARTED_AT_SELECT, _count: { select: { sets: { where: { completed: true } } } } } },
          notes: true,
          exercises: {
            orderBy: { order: "asc" },
            select: { id: true, exerciseId: true, prescribedSets: true, notes: true, section: true, mode: true, activity: true, exercise: { select: { name: true, slug: true, gifUrl: true, primaryMuscles: true } } },
          },
        },
      },
    },
  });
  if (!assignment) return null;

  // The fallback is for an athlete's own older generated plans; a library program is never generated.
  const prefs = storedPrefs(assignment.sourceProgram.goalTags) ?? (assignment.sourceProgram.isTemplate ? null : fallbackPrefs);
  const generated = prefs != null;
  const plan = prefs ? generatePlan(prefs) : null;
  const start = assignment.startDate.getTime();
  // An athlete's own plan from before prefs were stored with it still counts as generated.
  const selfServe = fallbackPrefs != null && !assignment.sourceProgram.isTemplate;
  const lighterWeeks = lighterWeeksOn(assignment, selfServe);
  const isDeload = (date: Date) => isLighterWeek(date, assignment, selfServe);

  const workouts: WorkoutSummary[] = assignment.assignedWorkouts.map((w) => ({
    id: w.id,
    logId: w.workoutLog?.completedAt ? w.workoutLog.id : null,
    sessionAt: w.workoutLog?.completedAt ? w.workoutLog.date.toISOString() : null,
    // Started and left with a set ticked in it (the calendar's Continue; started today, Today's Resume).
    draftAt: w.workoutLog && !w.workoutLog.completedAt && w.workoutLog._count.sets > 0 ? w.workoutLog.date.toISOString() : null,
    startedAt: w.workoutLog && !w.workoutLog.completedAt && w.workoutLog._count.sets > 0 ? startedAtOf(w.workoutLog).toISOString() : null,
    setsDone: w.workoutLog && !w.workoutLog.completedAt ? w.workoutLog._count.sets : 0,
    name: w.name,
    order: w.order,
    week: weekOf(w.scheduledDate.getTime(), start),
    date: iso(w.scheduledDate),
    status: planWorkoutStatus(w.status, w.workoutLog),
    note: w.notes,
    history: [],
    deload: isDeload(w.scheduledDate),
    estMinutes: estimate(w.exercises),
    exercises: w.exercises.map((e) => {
      const sets = (e.prescribedSets as RawSet[]) ?? [];
      return {
        aweId: e.id,
        exerciseId: e.exerciseId,
        slug: e.exercise.slug,
        kind: exerciseKind(e.exercise.primaryMuscles, { mode: e.mode, activity: e.activity, unit: sets[0]?.unit === "secs" ? "secs" : "reps", name: e.exercise.name }),
        name: displayName(e.exercise.slug, e.exercise.name),
        sets: sets.length,
        reps: repLabel(sets),
        repMin: sets[0]?.repMin ?? 0,
        repMax: sets[0]?.repMax ?? 0,
        unit: sets[0]?.unit === "secs" ? ("secs" as const) : ("reps" as const),
        weight: sets[0]?.weight ?? null,
        ...(() => {
          // What the coach wrote per set: the weight across the sets, RPE, rest, and a note on the exercise.
          const l = prescriptionLabels(sets);
          return { weightLabel: l.weight, rpe: l.rpe, rest: l.rest, note: e.notes?.trim() || null };
        })(),
        picture: pictureFor({ name: displayName(e.exercise.slug, e.exercise.name), gifUrl: e.exercise.gifUrl }),
        section: e.section,
      };
    }),
  }));
  // Under each workout: what was written after its past sessions (the logger's "how did it go" note).
  const notesBefore = noteHistory(
    assignment.assignedWorkouts.map((w, i) => ({
      id: w.id,
      name: w.name,
      week: workouts[i].week,
      sessionNote: w.workoutLog?.completedAt && w.workoutLog.clientNotes ? { date: iso(w.workoutLog.date), text: w.workoutLog.clientNotes } : null,
    }))
  );
  for (const w of workouts) w.history = notesBefore.get(w.id) ?? [];

  // The coach's own photos and clips win over the library's.
  const own = await mediaPictures(workspaceId, workouts.flatMap((w) => w.exercises.map((e) => ({ exerciseId: e.exerciseId, name: e.name }))));
  if (own.size > 0) for (const w of workouts) for (const e of w.exercises) e.picture = own.get(e.exerciseId) ?? e.picture;

  const rx: PlanOverview["rx"] = {};
  for (const w of assignment.assignedWorkouts) {
    if (planWorkoutStatus(w.status, w.workoutLog) !== "PLANNED") continue;
    for (const e of w.exercises) {
      if (rx[e.exerciseId]) continue;
      const first = ((e.prescribedSets as RawSet[]) ?? [])[0];
      if (!first) continue;
      const repMin = first.repMin ?? 8;
      rx[e.exerciseId] = { repMin, repMax: first.repMax ?? repMin, unit: first.unit === "secs" ? "secs" : "reps", deload: isDeload(w.scheduledDate) };
    }
  }

  // Up next and the week come from the day rule (plan order, not dates): the same answer Today, the calendar and the coach get.
  const { next: nextUpSummary, currentWeek, totalWeeks } = planSchedule(workouts, localDay(new Date(), "UTC"), "UTC");

  return {
    id: assignment.id,
    name: assignment.name,
    status: assignment.status,
    startDate: iso(assignment.startDate),
    totalWeeks,
    currentWeek,
    generated,
    lighterWeeks,
    prefs,
    goalText: assignment.goalText ?? prefs?.goalText ?? null,
    note: assignment.notes,
    weekNotes: readWeekNotes(assignment.weekNotes),
    blocks: plan?.blocks ?? [],
    rationale: plan?.rationale ?? [],
    workouts,
    nextUp: nextUpSummary,
    done: workouts.filter((w) => w.status === "LOGGED").length,
    rx,
  };
}
