/**
 * Editing a plan after it has been built.
 *
 * One set of functions, used by every surface that can change a plan: the
 * athlete's Plan screen, the workout logger, the coach's editor and the MCP
 * tools. Each takes the scope explicitly — which client, in which workspace —
 * and puts it in the query, so a caller can only ever touch their own plan.
 *
 * Nothing here deletes training history. Removing a workout or an exercise
 * detaches the sets already logged against it; they stay in the charts.
 */

import { prisma } from "@/lib/db/client";
import { liveExercise } from "@/lib/exercises/find";
import type { Prisma } from "@/app/generated/prisma/client";
import { CATALOG_BY_SLUG } from "./catalog";
import { ensureCatalog } from "./persist";
import { groupIn, splitIn, type PlanRow, type RowChange } from "./superset";
import { DONE } from "@/lib/sessions/status";
import { lastAdded, recordAdded, sameWorkout } from "@/lib/sessions/added-store";

/**
 * Whose plan, and which one. Without an assignmentId the edit applies to the
 * client's live plan only. A coach editing a draft passes its id explicitly,
 * so the athlete's live plan can never be changed by mistake.
 */
export type PlanScope = { clientId: string; workspaceId: string; assignmentId?: string };

export class PlanEditError extends Error {
  constructor(
    public readonly kind: "not_found" | "invalid",
    message: string
  ) {
    super(message);
    this.name = "PlanEditError";
  }
}
const notFound = (what = "That workout") => new PlanEditError("not_found", `${what} isn't part of this plan.`);
const invalid = (message: string) => new PlanEditError("invalid", message);

export const LIMITS = { workoutsPerWeek: 14, exercisesPerWorkout: 12, sets: 10, reps: 100, seconds: 14400, weight: 1000, note: 2000, name: 60 } as const;

const DAY_MS = 86_400_000;
/** The plan an edit may touch: the named one (live or a coach's draft), or else the live plan. */
const planWhere = (scope: PlanScope): Prisma.ProgramAssignmentWhereInput => ({
  clientId: scope.clientId,
  workspaceId: scope.workspaceId,
  ...(scope.assignmentId ? { id: scope.assignmentId, status: { in: ["ACTIVE", "PAUSED"] } } : { status: "ACTIVE" }),
});

type SetShape = { setNumber: number; weight: number | null; unit?: "reps" | "secs"; repMin: number; repMax: number; rpe: number | null; restSeconds: number | null; /** A cardio exercise's target distance, in metres. */ distanceM?: number | null };

const clampInt = (n: unknown, min: number, max: number, fallback: number) => {
  const v = Math.round(Number(n));
  return Number.isFinite(v) ? Math.min(Math.max(v, min), max) : fallback;
};
const cleanText = (text: unknown, max: number): string | null => {
  const t = typeof text === "string" ? text.replace(/\r\n/g, "\n").trim().slice(0, max) : "";
  return t.length > 0 ? t : null;
};

/** The workout, if it belongs to this client's editable plan. */
async function ownWorkout(scope: PlanScope, workoutId: string) {
  const w = await prisma.assignedWorkout.findFirst({
    where: { id: workoutId, workspaceId: scope.workspaceId, programAssignment: planWhere(scope) },
    select: { id: true, name: true, order: true, scheduledDate: true, status: true, programAssignmentId: true, sourceWorkoutId: true, _count: { select: { exercises: true } } },
  });
  if (!w) throw notFound();
  return w;
}

/** The exercise row, if it sits inside one of this client's editable workouts. */
async function ownExercise(scope: PlanScope, aweId: string) {
  const e = await prisma.assignedWorkoutExercise.findFirst({
    where: { id: aweId, workspaceId: scope.workspaceId, assignedWorkout: { programAssignment: planWhere(scope) } },
    select: { id: true, exerciseId: true, assignedWorkoutId: true, prescribedSets: true, order: true },
  });
  if (!e) throw notFound("That exercise");
  return e;
}

/**
 * How far a per-exercise edit reaches: this one workout ("this_week", the app's edits), or it and the same exercise in
 * every later instance of the same workout ("remaining"). Later = scheduled after it, still planned, with no session yet:
 * a logged or started workout is never changed. In "remaining", the workout itself is left alone when it is finished.
 */
export type Reach = "remaining" | "this_week";
/** What an edit changed: the workouts, the plan weeks they are in (1-indexed), and later instances skipped (a clash). */
export type Changed = { workouts: number; weeks: number[]; skipped: number };
type ReachRow = { id: string; exerciseId: string; assignedWorkoutId: string; prescribedSets: Prisma.JsonValue; week: number; first: boolean };

async function reachOf(scope: PlanScope, aweId: string, reach: Reach): Promise<ReachRow[]> {
  const e = await ownExercise(scope, aweId);
  const w = await prisma.assignedWorkout.findUniqueOrThrow({
    where: { id: e.assignedWorkoutId },
    select: { programAssignmentId: true, sourceWorkoutId: true, name: true, scheduledDate: true, workoutLog: { select: { completedAt: true } }, programAssignment: { select: { startDate: true } } },
  });
  const start = w.programAssignment.startDate.getTime();
  const weekOf = (d: Date) => Math.max(1, Math.floor(Math.round((d.getTime() - start) / DAY_MS) / 7) + 1);
  const self: ReachRow = { ...e, week: weekOf(w.scheduledDate), first: true };
  if (reach === "this_week") return [self];
  const later = await prisma.assignedWorkoutExercise.findMany({
    where: {
      exerciseId: e.exerciseId,
      id: { not: e.id },
      assignedWorkout: { ...sameWorkout(w), scheduledDate: { gt: w.scheduledDate }, status: "PLANNED", workoutLog: { is: null } },
    },
    orderBy: { assignedWorkout: { scheduledDate: "asc" } },
    select: { id: true, exerciseId: true, assignedWorkoutId: true, prescribedSets: true, assignedWorkout: { select: { scheduledDate: true } } },
  });
  const rows = later.map(({ assignedWorkout, ...r }) => ({ ...r, week: weekOf(assignedWorkout.scheduledDate), first: false }));
  return w.workoutLog?.completedAt ? rows : [self, ...rows];
}

const changedOf = (rows: ReachRow[], skipped = 0): Changed => ({
  workouts: new Set(rows.map((r) => r.assignedWorkoutId)).size,
  weeks: Array.from(new Set(rows.map((r) => r.week))).sort((a, b) => a - b),
  skipped,
});

/** A catalog slug, or the id of any exercise this workspace may see. */
async function resolveExercise(scope: PlanScope, ref: { slug?: string; exerciseId?: string }) {
  if (ref.slug) {
    if (!CATALOG_BY_SLUG[ref.slug]) throw invalid("Unknown exercise.");
    const ids = await ensureCatalog();
    const id = ids[ref.slug];
    if (!id) throw invalid("Unknown exercise.");
    return { id, unit: CATALOG_BY_SLUG[ref.slug].unit ?? ("reps" as const) };
  }
  if (ref.exerciseId) {
    // An exercise merged into another stands for that one.
    const e = await liveExercise(ref.exerciseId);
    if (!e || (e.workspaceId !== null && e.workspaceId !== scope.workspaceId)) throw notFound("That exercise");
    return { id: e.id, unit: CATALOG_BY_SLUG[e.slug]?.unit ?? ("reps" as const) };
  }
  throw invalid("Say which exercise.");
}

export type TargetInput = { sets?: number; repMin?: number; repMax?: number; weight?: number | null; restSeconds?: number; mode?: "STRENGTH" | "CARDIO"; activity?: "RUN" | "WALK" | "OTHER"; distanceM?: number | null; minutes?: number };

/** A cardio exercise is one entry: its target time in seconds (when the plan names one) and its target distance. No weight. */
export function buildCardioSets(input: TargetInput): SetShape[] {
  const seconds = input.minutes ? clampInt(input.minutes * 60, 60, LIMITS.seconds, 1800) : 1800;
  const distanceM = input.distanceM != null && Number.isFinite(input.distanceM) && input.distanceM > 0 ? Math.round(input.distanceM) : null;
  return [{ setNumber: 1, weight: null, unit: "secs", repMin: seconds, repMax: seconds, rpe: null, restSeconds: null, distanceM }];
}

function buildSets(input: TargetInput, unit: "reps" | "secs", previous?: SetShape[]): SetShape[] {
  const before = previous?.[0];
  const top = unit === "secs" ? LIMITS.seconds : LIMITS.reps;
  const sets = clampInt(input.sets ?? previous?.length, 1, LIMITS.sets, 3);
  const repMin = clampInt(input.repMin ?? before?.repMin, 1, top, unit === "secs" ? 30 : 8);
  const repMax = Math.max(repMin, clampInt(input.repMax ?? before?.repMax, 1, top, unit === "secs" ? 60 : 12));
  const rawWeight = input.weight === undefined ? (before?.weight ?? null) : input.weight;
  const weight = rawWeight == null || !Number.isFinite(rawWeight) || rawWeight <= 0 ? null : Math.min(rawWeight, LIMITS.weight);
  const restSeconds = clampInt(input.restSeconds ?? before?.restSeconds, 15, 600, 90);
  return Array.from({ length: sets }, (_, i) => ({ setNumber: i + 1, weight, unit, repMin, repMax, rpe: null, restSeconds }));
}

// ── Workouts ────────────────────────────────────────────────────────────────

/**
 * Add a workout to a week of the plan. It lands on the first free day of that
 * week, after the workouts already there. Start empty, or as a copy of an
 * existing workout.
 */
export async function addWorkout(scope: PlanScope, input: { week: number; name: string; copyFromWorkoutId?: string }): Promise<{ workoutId: string }> {
  const name = cleanText(input.name, LIMITS.name);
  if (!name) throw invalid("Give the workout a name.");

  const plan = await prisma.programAssignment.findFirst({
    where: planWhere(scope),
    orderBy: { createdAt: "desc" },
    select: { id: true, startDate: true, assignedWorkouts: { select: { id: true, order: true, scheduledDate: true } } },
  });
  if (!plan) throw notFound("An active plan");

  const lastWeek = plan.assignedWorkouts.reduce((m, w) => Math.max(m, Math.floor(Math.round((w.scheduledDate.getTime() - plan.startDate.getTime()) / DAY_MS) / 7) + 1), 1);
  const week = clampInt(input.week, 1, Math.max(lastWeek, 12), 1);
  const weekStart = new Date(plan.startDate);
  weekStart.setDate(weekStart.getDate() + (week - 1) * 7);
  const dayOf = (d: Date) => Math.round((d.getTime() - weekStart.getTime()) / DAY_MS);

  const inWeek = plan.assignedWorkouts.filter((w) => dayOf(w.scheduledDate) >= 0 && dayOf(w.scheduledDate) < 7);
  if (inWeek.length >= LIMITS.workoutsPerWeek) throw invalid("That week is full.");
  const taken = new Set(inWeek.map((w) => dayOf(w.scheduledDate)));
  const offset = [0, 1, 2, 3, 4, 5, 6].find((d) => !taken.has(d)) ?? 6;
  const scheduledDate = new Date(weekStart);
  scheduledDate.setDate(scheduledDate.getDate() + offset);

  // Slot it in after everything scheduled up to the end of that week.
  const weekEnd = weekStart.getTime() + 7 * DAY_MS;
  const order = plan.assignedWorkouts.filter((w) => w.scheduledDate.getTime() < weekEnd).reduce((m, w) => Math.max(m, w.order), 0) + 1;

  const source = input.copyFromWorkoutId
    ? await prisma.assignedWorkout.findFirst({
        where: { id: input.copyFromWorkoutId, programAssignmentId: plan.id },
        select: { exercises: { orderBy: { order: "asc" }, select: { exerciseId: true, order: true, prescribedSets: true, section: true } } },
      })
    : null;
  if (input.copyFromWorkoutId && !source) throw notFound("The workout to copy");

  const created = await prisma.$transaction(async (tx) => {
    await tx.assignedWorkout.updateMany({ where: { programAssignmentId: plan.id, order: { gte: order } }, data: { order: { increment: 1 } } });
    return tx.assignedWorkout.create({
      data: {
        workspaceId: scope.workspaceId,
        programAssignmentId: plan.id,
        name,
        scheduledDate,
        loggedBy: "CLIENT",
        status: "PLANNED",
        order,
        exercises: {
          create: (source?.exercises ?? []).map((e) => ({
            workspaceId: scope.workspaceId,
            exerciseId: e.exerciseId,
            order: e.order,
            prescribedSets: e.prescribedSets as Prisma.InputJsonValue,
            section: e.section,
          })),
        },
      },
      select: { id: true },
    });
  });
  return { workoutId: created.id };
}

export const WEEKDAYS = ["monday", "tuesday", "wednesday", "thursday", "friday", "saturday", "sunday"] as const;
export type Weekday = (typeof WEEKDAYS)[number];
const isoDay = (d: Date) => d.toISOString().slice(0, 10);
const plusDays = (day: string, k: number) => new Date(Date.parse(`${day}T12:00:00Z`) + k * DAY_MS).toISOString().slice(0, 10);
/** 0 = Monday. */
const dowOf = (day: string) => (new Date(`${day}T12:00:00Z`).getUTCDay() + 6) % 7;

/**
 * Add a workout on a weekday: on that day of the week (plan weeks are 7-day windows from the start date) in this plan
 * week only, or in it and every later week of the plan ("remaining"). Days before `today` (the person's calendar day) are
 * left out, as is a week that is full. Each lands on its real date, in plan order after what is on or before that day.
 * Returns the days it landed on (YYYY-MM-DD).
 */
export async function addWorkoutOnWeekday(
  scope: PlanScope,
  input: { name: string; weekday: Weekday; reach: Reach; today: string; week?: number; copyFromWorkoutId?: string }
): Promise<{ workouts: Array<{ workoutId: string; day: string; week: number }>; skippedFull: number }> {
  const name = cleanText(input.name, LIMITS.name);
  if (!name) throw invalid("Give the workout a name.");
  const plan = await prisma.programAssignment.findFirst({
    where: planWhere(scope),
    orderBy: { createdAt: "desc" },
    select: { id: true, startDate: true, assignedWorkouts: { select: { id: true, order: true, scheduledDate: true } } },
  });
  if (!plan) throw notFound("An active plan");

  const start = isoDay(plan.startDate);
  const weekOfDay = (day: string) => Math.floor(Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${start}T12:00:00Z`)) / DAY_MS) / 7) + 1;
  const rows = plan.assignedWorkouts.map((w) => ({ day: isoDay(w.scheduledDate), order: w.order }));
  const lastWeek = rows.reduce((m, r) => Math.max(m, weekOfDay(r.day)), 1);
  const fromWeek = input.week ?? Math.max(1, weekOfDay(input.today));
  const toWeek = input.reach === "this_week" ? fromWeek : lastWeek;
  if (fromWeek > Math.max(lastWeek, 12)) throw invalid("That week is past the end of the plan.");
  const offset = (WEEKDAYS.indexOf(input.weekday) - dowOf(start) + 7) % 7;
  const days: string[] = [];
  for (let k = fromWeek; k <= toWeek; k++) {
    const day = plusDays(start, (k - 1) * 7 + offset);
    if (day >= input.today) days.push(day);
  }
  if (days.length === 0) throw invalid(input.reach === "this_week" ? "That day has already passed this week." : "No weeks of the plan are left for that day.");

  const source = input.copyFromWorkoutId
    ? await prisma.assignedWorkout.findFirst({
        where: { id: input.copyFromWorkoutId, programAssignmentId: plan.id },
        select: { exercises: { orderBy: { order: "asc" }, select: { exerciseId: true, order: true, prescribedSets: true, section: true } } },
      })
    : null;
  if (input.copyFromWorkoutId && !source) throw notFound("The workout to copy");

  return prisma.$transaction(
    async (tx) => {
      const made: Array<{ workoutId: string; day: string; week: number }> = [];
      let skippedFull = 0;
      for (const day of days) {
        const week = weekOfDay(day);
        const inWeek = rows.filter((r) => weekOfDay(r.day) === week);
        if (inWeek.length >= LIMITS.workoutsPerWeek) {
          skippedFull++;
          continue;
        }
        // After what is on or before this day in its week; else before the week's first; else after the weeks before it.
        const before = inWeek.filter((r) => r.day <= day);
        const after = inWeek.filter((r) => r.day > day);
        const order = before.length
          ? Math.max(...before.map((r) => r.order)) + 1
          : after.length
            ? Math.min(...after.map((r) => r.order))
            : rows.filter((r) => r.day < day).reduce((m, r) => Math.max(m, r.order), 0) + 1;
        await tx.assignedWorkout.updateMany({ where: { programAssignmentId: plan.id, order: { gte: order } }, data: { order: { increment: 1 } } });
        for (const r of rows) if (r.order >= order) r.order++;
        const created = await tx.assignedWorkout.create({
          data: {
            workspaceId: scope.workspaceId,
            programAssignmentId: plan.id,
            name,
            // Plan dates are calendar days stored as the server's midnight of the day (read back with toISOString).
            scheduledDate: new Date(`${day}T00:00:00`),
            loggedBy: "CLIENT",
            status: "PLANNED",
            order,
            exercises: {
              create: (source?.exercises ?? []).map((e) => ({ workspaceId: scope.workspaceId, exerciseId: e.exerciseId, order: e.order, prescribedSets: e.prescribedSets as Prisma.InputJsonValue, section: e.section })),
            },
          },
          select: { id: true },
        });
        rows.push({ day, order });
        made.push({ workoutId: created.id, day, week });
      }
      return { workouts: made, skippedFull };
    },
    { timeout: 20_000, maxWait: 10_000 }
  );
}

/**
 * Take a workout out of the plan. Anything already logged in it is kept: the
 * session becomes a standalone one and its sets stay in the charts.
 */
export async function removeWorkout(scope: PlanScope, workoutId: string): Promise<void> {
  const w = await ownWorkout(scope, workoutId);
  await prisma.$transaction(async (tx) => {
    await tx.setLog.updateMany({ where: { assignedWorkoutExercise: { assignedWorkoutId: w.id } }, data: { assignedWorkoutExerciseId: null } });
    await tx.workoutLog.updateMany({ where: { assignedWorkoutId: w.id }, data: { assignedWorkoutId: null } });
    await tx.assignedWorkout.delete({ where: { id: w.id } });
    await tx.assignedWorkout.updateMany({ where: { programAssignmentId: w.programAssignmentId, order: { gt: w.order } }, data: { order: { decrement: 1 } } });
  });
}

// ── Exercises ───────────────────────────────────────────────────────────────

export async function addExercise(
  scope: PlanScope,
  input: { workoutId: string; slug?: string; exerciseId?: string } & TargetInput
): Promise<{ aweId: string }> {
  const w = await ownWorkout(scope, input.workoutId);
  if (w._count.exercises >= LIMITS.exercisesPerWorkout) throw invalid("That workout is full.");
  const exercise = await resolveExercise(scope, input);

  const existing = await prisma.assignedWorkoutExercise.findMany({ where: { assignedWorkoutId: w.id }, select: { exerciseId: true, order: true } });
  if (existing.some((e) => e.exerciseId === exercise.id)) throw invalid("That exercise is already in this workout.");

  const created = await prisma.assignedWorkoutExercise.create({
    data: {
      workspaceId: scope.workspaceId,
      assignedWorkoutId: w.id,
      exerciseId: exercise.id,
      order: existing.reduce((m, e) => Math.max(m, e.order), 0) + 1,
      prescribedSets: input.mode === "CARDIO" ? buildCardioSets(input) : buildSets(input, exercise.unit),
      section: "accessory",
      mode: input.mode === "CARDIO" ? "CARDIO" : "STRENGTH",
      activity: input.mode === "CARDIO" ? (input.activity ?? "OTHER") : null,
    },
    select: { id: true },
  });
  return { aweId: created.id };
}

/** Remove an exercise from a workout (and, reaching "remaining", from the later ones). Sets already logged for it are kept as history. */
export async function removeExercise(scope: PlanScope, aweId: string, reach: Reach = "this_week"): Promise<Changed> {
  const rows = await reachOf(scope, aweId, reach);
  const ids = rows.map((r) => r.id);
  await prisma.$transaction([
    prisma.setLog.updateMany({ where: { assignedWorkoutExerciseId: { in: ids } }, data: { assignedWorkoutExerciseId: null } }),
    prisma.assignedWorkoutExercise.deleteMany({ where: { id: { in: ids } } }),
  ]);
  return changedOf(rows);
}

/**
 * Replace an exercise with another in this one workout (and, reaching "remaining", in the later ones; one that has the
 * new exercise already is skipped and counted). Sets already logged stay with the exercise they were actually done on.
 */
export async function swapExercise(scope: PlanScope, input: { aweId: string; slug?: string; exerciseId?: string }, reach: Reach = "this_week"): Promise<Changed> {
  const rows = await reachOf(scope, input.aweId, reach);
  const next = await resolveExercise(scope, input);
  const todo = rows.filter((r) => r.exerciseId !== next.id);
  if (todo.length === 0) return changedOf([]);

  const clashes = new Set(
    (await prisma.assignedWorkoutExercise.findMany({ where: { assignedWorkoutId: { in: todo.map((r) => r.assignedWorkoutId) }, exerciseId: next.id }, select: { assignedWorkoutId: true } })).map((c) => c.assignedWorkoutId)
  );
  if (todo.some((r) => r.first && clashes.has(r.assignedWorkoutId))) throw invalid("That exercise is already in this workout.");
  const swap = todo.filter((r) => !clashes.has(r.assignedWorkoutId));

  const writes = swap.flatMap((r) => {
    const previous = (r.prescribedSets as SetShape[] | null) ?? [];
    // Keep the set count; the rep range carries over unless the unit changes; the weight never does.
    const sameUnit = (previous[0]?.unit ?? "reps") === next.unit;
    const sets = buildSets({ sets: previous.length || 3, weight: null, ...(sameUnit ? {} : { repMin: undefined, repMax: undefined }) }, next.unit, sameUnit ? previous : undefined);
    return [
      prisma.setLog.updateMany({ where: { assignedWorkoutExerciseId: r.id }, data: { assignedWorkoutExerciseId: null } }),
      prisma.assignedWorkoutExercise.update({ where: { id: r.id }, data: { exerciseId: next.id, prescribedSets: sets } }),
    ];
  });
  await prisma.$transaction(writes);
  return changedOf(swap, todo.length - swap.length);
}

/** Change the sets, rep range or target weight of one exercise in one workout (and, reaching "remaining", in the later ones). */
export async function setTargets(scope: PlanScope, input: { aweId: string } & TargetInput, reach: Reach = "this_week"): Promise<Changed> {
  const rows = await reachOf(scope, input.aweId, reach);
  await prisma.$transaction(
    rows.map((r) => {
      const previous = (r.prescribedSets as SetShape[] | null) ?? [];
      const unit = previous[0]?.unit === "secs" ? "secs" : "reps";
      return prisma.assignedWorkoutExercise.update({ where: { id: r.id }, data: { prescribedSets: buildSets(input, unit, previous) } });
    })
  );
  return changedOf(rows);
}

// ── Supersets kept in the plan ──────────────────────────────────────────────

export type Grouping = { kind: "group"; aweIds: string[] } | { kind: "split"; aweId: string };

/**
 * Keep a superset made (or split) mid-session: in this workout and in every later instance of it that isn't logged yet.
 * "The same workout" is the one made from the same template workout (sourceWorkoutId), or, for a plan with no template,
 * the one with the same name; later is after it in plan order, still planned, with no session. Each instance is matched by
 * exerciseId; one that lacks an exercise is skipped and counted. Logged workouts are never touched. One transaction.
 */
export async function keepGrouping(scope: PlanScope, input: { workoutId: string } & Grouping): Promise<{ updated: number; skipped: number }> {
  const w = await ownWorkout(scope, input.workoutId);
  const rowSelect = { id: true, exerciseId: true, order: true, section: true } as const;
  const toRows = (rs: Array<{ id: string; exerciseId: string; order: number; section: string | null }>): PlanRow[] => rs.map((r) => ({ aweId: r.id, exerciseId: r.exerciseId, order: r.order, section: r.section }));
  const mine = toRows(await prisma.assignedWorkoutExercise.findMany({ where: { assignedWorkoutId: w.id }, select: rowSelect }));
  const ids = input.kind === "group" ? input.aweIds : [input.aweId];
  if (new Set(ids).size !== ids.length) throw invalid("Pick two different exercises.");
  const exerciseIds = ids.map((id) => mine.find((r) => r.aweId === id)?.exerciseId);
  if (exerciseIds.some((x) => x == null)) throw notFound("That exercise");
  const change = (rows: PlanRow[]) => (input.kind === "group" ? groupIn(rows, exerciseIds as string[]) : splitIn(rows, exerciseIds[0]!));

  const here = change(mine);
  if (here == null) throw notFound("That exercise");

  const later = await prisma.assignedWorkout.findMany({
    where: {
      programAssignmentId: w.programAssignmentId,
      order: { gt: w.order },
      status: "PLANNED",
      workoutLog: { is: null },
      ...(w.sourceWorkoutId ? { sourceWorkoutId: w.sourceWorkoutId } : { sourceWorkoutId: null, name: w.name }),
    },
    select: { id: true, exercises: { select: rowSelect } },
  });
  let skipped = 0;
  const writes: Array<{ workoutId: string; later: boolean; change: RowChange }> = here.map((c) => ({ workoutId: w.id, later: false, change: c }));
  let updated = 0;
  for (const inst of later) {
    const c = change(toRows(inst.exercises));
    if (c == null) skipped++;
    else if (c.length > 0) {
      updated++;
      for (const x of c) writes.push({ workoutId: inst.id, later: true, change: x });
    }
  }
  await prisma.$transaction(
    writes.map(({ workoutId, later, change: c }) =>
      prisma.assignedWorkoutExercise.updateMany({
        // A later instance logged meanwhile is left alone (this workout itself may have its session open).
        where: { id: c.aweId, assignedWorkoutId: workoutId, ...(!later ? {} : { assignedWorkout: { status: "PLANNED", workoutLog: { is: null } } }) },
        data: { order: c.order, section: c.section },
      })
    )
  );
  return { updated, skipped };
}

/**
 * The card's two actions: add what was added last time to this workout ("Add to today only"), or to this one and every
 * later unfinished one of the same workout in the plan ("Add to plan from now on"). A workout that has the exercise
 * already, or is full, is skipped. One transaction. The ones added today go on today's session's list too, as if added
 * by hand (the session is started if need be, on `date` or today).
 */
export async function addLastTime(
  scope: PlanScope,
  input: { workoutId: string; fromNowOn: boolean; exerciseIds?: string[]; date?: Date }
): Promise<{ today: number; laterWorkouts: number; laterRows: number; skipped: number; workoutLogId: string | null }> {
  const w = await prisma.assignedWorkout.findFirst({
    where: { id: input.workoutId, workspaceId: scope.workspaceId, programAssignment: planWhere(scope) },
    select: { id: true, name: true, order: true, programAssignmentId: true, sourceWorkoutId: true, workoutLog: { select: { completedAt: true } }, exercises: { select: { exerciseId: true } } },
  });
  if (!w) throw notFound();
  let offer = await lastAdded({
    clientId: scope.clientId,
    workout: { ...w, done: w.workoutLog?.completedAt != null, exerciseIds: w.exercises.map((e) => e.exerciseId) },
  });
  if (input.exerciseIds) offer = offer.filter((e) => input.exerciseIds!.includes(e.exerciseId));
  if (offer.length === 0) throw invalid("Those are in this workout already.");

  // Last time's rows say how it was done (and any change made to it since); the stored prescription stands in once a row is gone.
  const [rows, live] = await Promise.all([
    prisma.assignedWorkoutExercise.findMany({ where: { id: { in: offer.map((e) => e.aweId) } }, select: { id: true, prescribedSets: true, mode: true, activity: true } }),
    Promise.all(offer.map((e) => liveExercise(e.exerciseId))),
  ]);
  const items = offer.map((e, i) => {
    const row = rows.find((r) => r.id === e.aweId);
    const raw = (Array.isArray(row?.prescribedSets) ? row.prescribedSets : Array.isArray(e.prescribedSets) ? e.prescribedSets : null) as SetShape[] | null;
    // The weight is worked out from last time, so none is written in.
    const sets = raw?.length ? raw.map((x) => ({ ...x, weight: null })) : buildSets({}, "reps");
    return { exerciseId: live[i]?.id ?? e.exerciseId, prescribedSets: sets, mode: row?.mode ?? ("STRENGTH" as const), activity: row?.activity ?? null };
  });

  return prisma.$transaction(
    async (tx) => {
      const later = input.fromNowOn
        ? await tx.assignedWorkout.findMany({
            where: { ...sameWorkout(w), id: { not: w.id }, order: { gt: w.order }, NOT: DONE },
            select: { id: true },
          })
        : [];
      const targets = [w.id, ...later.map((x) => x.id)];
      const existing = await tx.assignedWorkoutExercise.findMany({ where: { assignedWorkoutId: { in: targets } }, select: { assignedWorkoutId: true, exerciseId: true, order: true } });
      let skipped = 0;
      const todayIds: string[] = [];
      const laterRows: Prisma.AssignedWorkoutExerciseCreateManyInput[] = [];
      for (const target of targets) {
        const mine = existing.filter((e) => e.assignedWorkoutId === target);
        let order = mine.reduce((m, e) => Math.max(m, e.order), 0);
        let count = mine.length;
        for (const it of items) {
          if (mine.some((e) => e.exerciseId === it.exerciseId) || count >= LIMITS.exercisesPerWorkout) {
            skipped++;
            continue;
          }
          const row = {
            workspaceId: scope.workspaceId,
            assignedWorkoutId: target,
            exerciseId: it.exerciseId,
            order: ++order,
            prescribedSets: it.prescribedSets as Prisma.InputJsonValue,
            section: "accessory",
            mode: it.mode,
            activity: it.activity,
          };
          count++;
          if (target === w.id) todayIds.push((await tx.assignedWorkoutExercise.create({ data: row, select: { id: true } })).id);
          else laterRows.push(row);
        }
      }
      if (laterRows.length) await tx.assignedWorkoutExercise.createMany({ data: laterRows });
      let workoutLogId: string | null = null;
      for (const aweId of todayIds) ({ workoutLogId } = await recordAdded({ clientId: scope.clientId, assignedWorkoutId: w.id, aweId, date: input.date }, tx));
      return { today: todayIds.length, laterWorkouts: new Set(laterRows.map((r) => r.assignedWorkoutId)).size, laterRows: laterRows.length, skipped, workoutLogId };
    },
    { timeout: 20_000, maxWait: 10_000 }
  );
}

// ── Notes ───────────────────────────────────────────────────────────────────

export async function setWorkoutNote(scope: PlanScope, workoutId: string, text: string | null): Promise<void> {
  const w = await ownWorkout(scope, workoutId);
  await prisma.assignedWorkout.update({ where: { id: w.id }, data: { notes: cleanText(text, LIMITS.note) } });
}

/**
 * Turn the plan's lighter weeks on or off. Nothing stored is rewritten: the
 * weeks are read from this switch, so turning it back restores the plan.
 */
export async function setLighterWeeks(scope: PlanScope, on: boolean): Promise<void> {
  const { count } = await prisma.programAssignment.updateMany({ where: planWhere(scope), data: { lighterWeeks: on } });
  if (count === 0) throw notFound("An active plan");
}

export async function setPlanNote(scope: PlanScope, text: string | null): Promise<void> {
  const { count } = await prisma.programAssignment.updateMany({
    where: planWhere(scope),
    data: { notes: cleanText(text, LIMITS.note) },
  });
  if (count === 0) throw notFound("An active plan");
}
