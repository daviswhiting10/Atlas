"use server";

import { CardioTarget } from "@/lib/plan/cardio-target";
import { revalidatePath } from "next/cache";
import { deleteSessionRows } from "@/lib/sessions/delete";
import { remapSets, slotsByWeek, type Slot } from "@/lib/sessions/reassign";
import { buildSessionSummary } from "@/lib/sessions/summary";
import type { CalendarSession } from "@/lib/history/calendar";
import { MAX_SESSION_NOTE, saveSessionNote } from "@/lib/sessions/notes";
import { DONE, PLAN_SOURCE_SELECT, planSessionSource } from "@/lib/sessions/status";
import { z } from "zod";
import { MAX_SECONDS, TARGET_LIMIT_MESSAGE } from "@/lib/sessions/duration";
import { timedRx } from "@/lib/sessions/volume";
import { auth } from "@/lib/auth";
import { athleteIdentity } from "@/lib/athlete/identity";
import { prisma } from "@/lib/db/client";
import { GOALS, normalizePrefs, resolvePrefs } from "@/lib/plan/generator";
import { createHandBuiltPlan, createPlanForClient, ensureCatalog } from "@/lib/plan/persist";
import { CLOSEST_FIT, isCustomGoal } from "@/lib/plan/custom-goal";
import { CUSTOM_PLANS_PER_DAY, customPlanOrClosest, customPlansToday } from "@/lib/plan/custom-plan";
import { assignProgram } from "@/lib/db/programs";
import { checkSessionMilestones } from "@/lib/progress/milestones";
import { MAX_SETS, TZ_COOKIE, getLoggerData, getProgress, type LoggerSet } from "@/lib/athlete/data";
import { cookies } from "next/headers";
import { safeTimeZone } from "@/lib/athlete/sessions";
import { MAX_SESSION_MIN, STARTED_AT_SELECT, finishMinutes, startedAtOf } from "@/lib/sessions/started-at";
import { sessionInProgress } from "@/lib/sessions/in-progress";
import { moveSessionDate } from "@/lib/sessions/move-date";
import type { SessionPoint } from "@/lib/plan/overload";
import { toMetres } from "@/lib/cardio";
import { replayConflict, type ServerSetState } from "@/lib/sessions/replay";
import { implementsToStore } from "@/lib/exercises/implements";
import { MAX_EXERCISE_NOTE, cardioInfo, cleanDistance, cleanLevel, cleanNote, noteCarrier } from "@/lib/sessions/cardio-set";
import { resetPlanRows, sessionsOnPlan } from "@/lib/plan/reset-progress";
import { isGuestEmail } from "@/lib/guest-rules";
import { forgetAdded, recordAdded } from "@/lib/sessions/added-store";
import {
  LIMITS,
  PlanEditError,
  addExercise,
  addLastTime,
  addWorkout,
  keepGrouping,
  removeExercise,
  removeWorkout,
  setPlanNote,
  setTargets,
  setWorkoutNote,
  swapExercise,
  type PlanScope,
} from "@/lib/plan/edit";

// Every write derives the athlete from the session — never from the request —
// and re-checks ownership of the row it touches.
async function requireAthlete() {
  const session = await auth();
  // A client's own profile, or a coach's My training.
  const identity = await athleteIdentity(session?.user);
  if (!identity) throw new Error("Unauthorized");
  return { clientId: identity.clientId, workspaceId: identity.workspaceId };
}

const clean = (n: number | null, max: number) =>
  n == null || !Number.isFinite(n) || n < 0 ? null : Math.min(n, max);

// Server actions are public endpoints: TypeScript types are not enforced at
// runtime, so every input is parsed.
const SaveSetInput = z.object({
  assignedWorkoutId: z.string().min(1).max(64),
  aweId: z.string().min(1).max(64),
  setNumber: z.number().int().min(1).max(MAX_SETS),
  weight: z.number().nullable(),
  reps: z.number().nullable(),
  done: z.boolean(),
  /** Dumbbells and kettlebells: 2 = per hand, 1 = one bell. Ignored for other equipment (lib/exercises/implements.ts). */
  implements: z.number().int().min(1).max(2).nullish(),
  setLogId: z.string().max(64).nullish(),
  /** Only on a save replayed after being offline: whether the phone last knew this set as ticked on the server. */
  expectDone: z.boolean().optional(),
  /** A cardio set: metres covered, and the machine's level or incline (one decimal). Left out: unchanged. Ignored on strength. */
  distanceM: z.number().finite().min(0).max(500_000).nullish(),
  level: z.number().finite().min(0).max(100).nullish(),
  /** The athlete's note on the exercise (one per exercise per session), carried by this save. Left out: unchanged; empty removes it. */
  note: z.string().max(MAX_EXERCISE_NOTE * 2).transform((t) => t.trim()).pipe(z.string().max(MAX_EXERCISE_NOTE)).nullish(),
});
const WorkoutRef = z.object({ assignedWorkoutId: z.string().min(1).max(64) });

const MAX_REBUILDS_PER_HOUR = 5;

function refresh() {
  revalidatePath("/today");
  revalidatePath("/plan");
  revalidatePath("/progress");
}

/**
 * Save (or update) one set. Creates today's workout log on the first set; its creation is the session's stored start
 * (lib/sessions/started-at), returned with every save so the logger's clock runs from it.
 */
export async function saveSet(raw: z.input<typeof SaveSetInput>): Promise<{ workoutLogId: string; setLogId: string; startedAt: string; conflict?: ServerSetState }> {
  const { clientId } = await requireAthlete();
  const input = SaveSetInput.parse(raw);

  const awe = await prisma.assignedWorkoutExercise.findFirst({
    where: {
      id: input.aweId,
      assignedWorkoutId: input.assignedWorkoutId,
      assignedWorkout: { programAssignment: { clientId } },
    },
    select: { exerciseId: true, mode: true, activity: true, prescribedSets: true, exercise: { select: { name: true, equipment: true } }, assignedWorkout: { select: PLAN_SOURCE_SELECT } },
  });
  if (!awe) throw new Error("Workout not found");
  const first = Array.isArray(awe.prescribedSets) ? (awe.prescribedSets[0] as { unit?: string } | undefined) : undefined;
  const cardio = cardioInfo({ mode: awe.mode, activity: awe.activity, unit: first?.unit === "secs" ? "secs" : "reps", name: awe.exercise.name });

  const findLog = () =>
    prisma.workoutLog.findUnique({
      where: { assignedWorkoutId: input.assignedWorkoutId },
      select: { id: true, clientId: true, ...STARTED_AT_SELECT },
    });
  const found = await findLog();
  // Only a tick starts a session: a save with nothing ticked (a note typed before any set) never creates one.
  if (!found && !input.done) throw new Error("Nothing to save yet");
  const log =
    found ??
    (await prisma.workoutLog
      .create({
        data: {
          clientId,
          assignedWorkoutId: input.assignedWorkoutId,
          source: planSessionSource(awe.assignedWorkout.programAssignment.sourceProgram),
          date: new Date(),
        },
        select: { id: true, clientId: true, ...STARTED_AT_SELECT },
      })
      // Two tabs logging the first set at once: the loser of the race reuses the winner's log.
      .catch(() => findLog()));
  if (!log || log.clientId !== clientId) throw new Error("Workout not found");
  const startedAt = startedAtOf(log).toISOString();
  // The first set started the session: Today and Plan now show it in progress (and the app's copies of them are dropped).
  if (!found) refresh();

  const repsCap = cardio || timedRx(awe.prescribedSets, awe.mode) ? MAX_SECONDS : 1000;
  const data = {
    // A cardio set has no weight (its row has no weight field).
    weight: cardio ? null : clean(input.weight, 1000),
    // A timed or cardio set's reps are seconds: up to the logger's longest time (4 h), not 1000 (a 20-minute ride is 1200).
    reps: clean(input.reps, repsCap) == null ? null : Math.round(clean(input.reps, repsCap) as number),
    completed: input.done,
    // Distance and level only on cardio (level only on a machine), only when sent. Never into weight, rpe or bandColor.
    ...(cardio && input.distanceM !== undefined && { distanceM: cleanDistance(input.distanceM) }),
    ...(cardio?.machine && input.level !== undefined && { level: cleanLevel(input.level) }),
  };

  const existing = input.setLogId
    ? await prisma.setLog.findFirst({ where: { id: input.setLogId, workoutLogId: log.id }, select: { id: true, completed: true, weight: true, reps: true } })
    : await prisma.setLog.findFirst({
        where: { workoutLogId: log.id, assignedWorkoutExerciseId: input.aweId, setNumber: input.setNumber },
        select: { id: true, completed: true, weight: true, reps: true },
      });

  // A save replayed after being offline: if another device changed this set meanwhile, keep theirs and say so.
  if (input.expectDone !== undefined && existing && replayConflict(input.expectDone, existing)) {
    return { workoutLogId: log.id, setLogId: existing.id, startedAt, conflict: { done: existing.completed, weight: existing.weight == null ? null : Number(existing.weight), reps: existing.reps } };
  }

  const setLogId = existing
    ? (await prisma.setLog.update({ where: { id: existing.id }, data: { ...data, implements: implementsToStore(awe.exercise, input.implements, false) }, select: { id: true } })).id
    : (
        await prisma.setLog.create({
          data: {
            ...data,
            implements: implementsToStore(awe.exercise, input.implements, true),
            workoutLogId: log.id,
            exerciseId: awe.exerciseId,
            assignedWorkoutExerciseId: input.aweId,
            setNumber: input.setNumber,
          },
          select: { id: true },
        })
      ).id;

  // The exercise's note goes on the row that already has it, else its lowest-numbered row (lib/sessions/cardio-set noteCarrier).
  if (input.note !== undefined) {
    const rows = await prisma.setLog.findMany({ where: { workoutLogId: log.id, assignedWorkoutExerciseId: input.aweId }, select: { id: true, setNumber: true, note: true } });
    const carrier = noteCarrier(rows);
    const note = cleanNote(input.note);
    if (carrier && carrier.note !== note) await prisma.setLog.update({ where: { id: carrier.id }, data: { note } });
  }

  return { workoutLogId: log.id, setLogId, startedAt };
}

/**
 * The athlete's own note on a session, from Session complete (an ATHLETE SessionNote; the coach's note is separate).
 * Only their own session; empty text removes it.
 */
export async function saveMySessionNote(raw: { assignedWorkoutId: string; text: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const input = z.object({ assignedWorkoutId: z.string().min(1).max(64), text: z.string().max(MAX_SESSION_NOTE * 2) }).safeParse(raw);
  if (!input.success) return { ok: false, error: "That note is too long." };
  try {
    const { clientId } = await requireAthlete();
    const log = await prisma.workoutLog.findFirst({ where: { assignedWorkoutId: input.data.assignedWorkoutId, clientId }, select: { id: true, date: true } });
    if (!log) return { ok: false, error: "Log a set first, then add your note." };
    await saveSessionNote({ workoutLogId: log.id, clientId, date: log.date, role: "ATHLETE", text: input.data.text });
    refresh();
    return { ok: true };
  } catch (err) {
    console.error("[session note]", err);
    return { ok: false, error: "Couldn't save your note. Please try again." };
  }
}

const QuickCardioInput = z.object({
  activity: z.enum(["RUN", "WALK", "OTHER"]),
  minutes: z.number().int().min(1).max(600),
  distance: z.number().finite().min(0).max(500).nullish(),
  unit: z.enum(["mi", "km"]).default("mi"),
  /** What to call it when the type alone doesn't say (a swim is "other" cardio, named Swim). */
  label: z.string().trim().min(1).max(30).optional(),
});

/**
 * A quick log of cardio or a walk: a finished session with the type, the minutes and, if they said, how far. It counts
 * today (the heatmap's colour is minutes, and its corner icon is the type). No plan exercise is behind it.
 */
export async function logCardio(raw: unknown): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = await requireAthlete();
  const parsed = QuickCardioInput.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Minutes are a whole number from 1 to 600." };
  const { activity, minutes, distance, unit, label } = parsed.data;
  const now = new Date();
  await prisma.workoutLog.create({
    data: {
      clientId,
      source: "OFF_PLAN",
      title: label ?? (activity === "WALK" ? "Walk" : activity === "RUN" ? "Run" : "Cardio"),
      date: now,
      completedAt: now,
      durationMin: minutes,
      activity,
      distanceM: distance ? toMetres(distance, unit) : null,
    },
  });
  refresh();
  return { ok: true };
}

/**
 * Lifts' histories for Progress's charts, fetched when the lift chooser opens or a lift is picked (the page itself no
 * longer carries every lift's). Only the signed-in athlete's own, by lift id.
 */
export async function exerciseSeries(raw: unknown): Promise<Record<string, SessionPoint[]>> {
  await requireAthlete();
  const { exerciseIds } = z.object({ exerciseIds: z.array(z.string().min(1).max(64)).min(1).max(60) }).parse(raw);
  const wanted = new Set(exerciseIds);
  const progress = await getProgress();
  const out: Record<string, SessionPoint[]> = {};
  for (const e of progress.exercises) if (wanted.has(e.exerciseId)) out[e.exerciseId] = e.series;
  return out;
}

export async function finishWorkout(raw: { assignedWorkoutId: string; durationMin?: number }): Promise<void> {
  const { clientId, workspaceId } = await requireAthlete();
  const input = WorkoutRef.extend({ durationMin: z.number().optional() }).parse(raw);
  const workout = await prisma.assignedWorkout.findFirst({
    where: { id: input.assignedWorkoutId, programAssignment: { clientId } },
    select: { id: true, workoutLog: { select: { id: true, completedAt: true, ...STARTED_AT_SELECT, sets: { where: { completed: true }, select: { id: true }, take: 1 } } } },
  });
  if (!workout) throw new Error("Workout not found");
  if (!workout.workoutLog || workout.workoutLog.sets.length === 0) throw new Error("Log at least one set first");

  // The first finish stores the length: the phone's minutes from the stored start to the tap, checked against the server's
  // own clock (lib/sessions/started-at finishMinutes). Saving a finished session again sends none and keeps its length.
  const first = workout.workoutLog.completedAt == null;
  const duration = first ? finishMinutes(input.durationMin, startedAtOf(workout.workoutLog), new Date()) : clean(input.durationMin ?? null, MAX_SESSION_MIN);
  await prisma.$transaction([
    // They finished it (first finish only: saving it again later doesn't change who finished it).
    ...(first ? [prisma.assignedWorkout.update({ where: { id: workout.id }, data: { loggedBy: "CLIENT" as const } })] : []),
    prisma.workoutLog.update({
      where: { id: workout.workoutLog.id },
      // Done is the session's to say. Saving changes later keeps when it was first finished.
      data: { completedAt: workout.workoutLog.completedAt ?? new Date(), ...(duration == null ? {} : { durationMin: Math.round(duration) }) },
    }),
    prisma.clientProfile.update({ where: { id: clientId }, data: { lastContactAt: new Date() } }),
  ]);

  // Session-count milestones feed the coach's view; never block the athlete on them.
  checkSessionMilestones(workspaceId, clientId).catch((err: unknown) => console.error("[milestones] session check:", err));
  refresh();
}

/** Skip a workout so the next one moves up, or bring a skipped one back. */
export async function setWorkoutSkipped(raw: { assignedWorkoutId: string; skipped: boolean }): Promise<void> {
  const { clientId } = await requireAthlete();
  const input = WorkoutRef.extend({ skipped: z.boolean() }).parse(raw);
  const { count } = await prisma.assignedWorkout.updateMany({
    where: {
      id: input.assignedWorkoutId,
      programAssignment: { clientId },
      status: input.skipped ? "PLANNED" : "SKIPPED",
      // A finished workout can't be skipped.
      NOT: DONE,
    },
    data: { status: input.skipped ? "SKIPPED" : "PLANNED" },
  });
  if (count === 0) throw new Error("That workout can't be changed");
  refresh();
}

/** The account behind a client profile, and whether it is a guest (guests never call the AI). */
async function whoRebuilds(clientId: string): Promise<{ userId: string | null; isGuest: boolean }> {
  const p = await prisma.clientProfile.findUnique({ where: { id: clientId }, select: { user: { select: { id: true, email: true } } } });
  return { userId: p?.user?.id ?? null, isGuest: isGuestEmail(p?.user?.email ?? "") };
}

/** Regenerate the plan from new goals. Logged history is kept. */
export async function rebuildPlan(rawPrefs: unknown): Promise<void> {
  const { clientId, workspaceId } = await requireAthlete();
  const prefs = normalizePrefs(rawPrefs);

  const profile = await prisma.clientProfile.findUnique({ where: { id: clientId }, select: { goalTargets: true } });
  const existing = (profile?.goalTargets as Record<string, unknown> | null) ?? {};
  const meta = existing.athlete as { demo?: boolean } | undefined;
  // Only athletes who generated their own plan may replace it. A client whose
  // coach wrote their program must not be able to overwrite it from here.
  if (!meta) throw new Error("Your plan is managed by your coach");

  const recent = await prisma.programAssignment.count({
    where: { clientId, createdAt: { gte: new Date(Date.now() - 3_600_000) } },
  });
  if (recent >= MAX_REBUILDS_PER_HOUR) throw new Error("You've rebuilt your plan a lot in the last hour. Try again later.");

  await ensureCatalog();
  // A goal the built-in goals don't cover: the AI writes the plan (a guest, or past the day's cap, gets the closest generated plan).
  if (isCustomGoal(prefs.goalText)) {
    const { userId, isGuest } = await whoRebuilds(clientId);
    const startDate = new Date();
    if (!isGuest && userId && (await customPlansToday(userId)) < CUSTOM_PLANS_PER_DAY) {
      await customPlanOrClosest({ workspaceId, clientId, userId, prefs, startDate });
    } else {
      await prisma.$transaction(async (tx) => {
        const plan = await createPlanForClient({ workspaceId, clientId, prefs, startDate }, tx);
        await tx.programAssignment.update({ where: { id: plan.assignmentId }, data: { weekNotes: [{ week: 1, text: CLOSEST_FIT }] } });
      }, { timeout: 20_000, maxWait: 10_000 });
    }
    await prisma.clientProfile.update({ where: { id: clientId }, data: { goalTargets: { ...existing, athlete: { prefs, demo: meta.demo === true } } } });
    refresh();
    revalidatePath("/you");
    return;
  }
  await prisma.$transaction(
    async (tx) => {
      await createPlanForClient({ workspaceId, clientId, prefs, startDate: new Date() }, tx);
      await tx.clientProfile.update({
        where: { id: clientId },
        data: {
          primaryGoal: GOALS[resolvePrefs(prefs).goal].primaryGoal,
          goalTargets: { ...existing, athlete: { prefs, demo: meta.demo === true } },
        },
      });
    },
    { timeout: 20_000, maxWait: 10_000 }
  );
  refresh();
  revalidatePath("/you");
}

/** "Build it myself": an empty plan to fill in the plan editor. Only someone who makes their own plan, and only with no live plan. */
export async function startOwnPlan(): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId, workspaceId } = await requireAthlete();
  if (!(await makesOwnPlan(clientId))) return { ok: false, error: "Your plan is managed by your coach." };
  const live = await prisma.programAssignment.count({ where: { clientId, status: "ACTIVE" } });
  if (live > 0) return { ok: false, error: "You already have a plan." };
  try {
    await createHandBuiltPlan({ workspaceId, clientId, startDate: new Date() });
  } catch (err) {
    console.error("[own plan]", err);
    return { ok: false, error: "Couldn't start a plan. Please try again." };
  }
  refresh();
  return { ok: true };
}

// ── Restarting the plan ──────────────────────────────────────────────────────

/**
 * Who may restart a plan: someone who makes their own plan (a self-made account, a coach on their own training), on their
 * own active plan. Not a coach's client (the same rule as editing the plan), not a guest, not a demo account.
 */
async function ownActivePlan(): Promise<{ ok: true; clientId: string; assignmentId: string } | { ok: false; error: string }> {
  const session = await auth();
  const identity = await athleteIdentity(session?.user);
  if (!identity) throw new Error("Unauthorized");
  const { clientId, workspaceId } = identity;
  if (isGuestEmail(session?.user?.email ?? "")) return { ok: false, error: "Save your account to restart a plan." };
  const profile = await prisma.clientProfile.findUnique({ where: { id: clientId }, select: { goalTargets: true } });
  const meta = (profile?.goalTargets as { athlete?: { demo?: boolean } } | null)?.athlete;
  if (!meta) return { ok: false, error: "Your plan is managed by your coach." };
  if (meta.demo === true) return { ok: false, error: "The demo can't be restarted." };
  const plan = await prisma.programAssignment.findFirst({ where: { clientId, workspaceId, status: "ACTIVE" }, orderBy: { createdAt: "desc" }, select: { id: true } });
  if (!plan) return { ok: false, error: "You don't have a plan." };
  return { ok: true, clientId, assignmentId: plan.id };
}

/** What a restart would delete: the sessions on your active plan (the confirm sheet's count), and the workouts it brings back. */
export async function planProgressToReset(): Promise<{ ok: true; assignmentId: string; sessions: number; skipped: number } | { ok: false; error: string }> {
  const own = await ownActivePlan();
  if (!own.ok) return own;
  const [sessions, skipped] = await Promise.all([
    prisma.workoutLog.count({ where: sessionsOnPlan(own.assignmentId, own.clientId) }),
    prisma.assignedWorkout.count({ where: { programAssignmentId: own.assignmentId, status: { not: "PLANNED" } } }),
  ]);
  return { ok: true, assignmentId: own.assignmentId, sessions, skipped };
}

/**
 * Restart your plan: every session on it goes (sets, notes, challenge tags), skipped workouts come back, and up next is
 * Week 1 Day 1. Only the plan the sheet counted: if it is no longer your active plan, nothing happens. Dates stay.
 */
export async function resetPlanProgress(raw: { assignmentId: string }): Promise<{ ok: true; sessions: number } | { ok: false; error: string }> {
  const parsed = z.object({ assignmentId: z.string().min(1).max(64) }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That plan isn't there." };
  const own = await ownActivePlan();
  if (!own.ok) return own;
  if (own.assignmentId !== parsed.data.assignmentId) return { ok: false, error: "That plan isn't there." };
  const { sessions } = await prisma.$transaction((tx) => resetPlanRows(tx, { assignmentId: own.assignmentId, clientId: own.clientId }), { timeout: 20_000, maxWait: 10_000 });
  refresh();
  return { ok: true, sessions };
}

// ── Editing the plan ─────────────────────────────────────────────────────────
// Thin wrappers over lib/plan/edit.ts, which the coach editor and the MCP
// tools call too. These return a result instead of throwing, because Next
// hides the message of an error thrown from a server action in production and
// the athlete should be told why something was refused.

export type EditResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string };

/** Only someone who makes their own plan may restructure it: a coach's client keeps the plan as the coach wrote it. */
async function makesOwnPlan(clientId: string): Promise<boolean> {
  const profile = await prisma.clientProfile.findUnique({ where: { id: clientId }, select: { goalTargets: true } });
  return !!(profile?.goalTargets as { athlete?: unknown } | null)?.athlete;
}

async function edit<T extends object>(run: (scope: PlanScope) => Promise<T | void>, workoutId?: string, own = false): Promise<EditResult<T>> {
  try {
    const { clientId, workspaceId } = await requireAthlete();
    if (own && !(await makesOwnPlan(clientId))) return { ok: false, error: "Your plan is managed by your coach." };
    const result = await run({ clientId, workspaceId });
    refresh();
    if (workoutId) revalidatePath(`/workouts/${workoutId}`);
    return { ok: true, ...((result ?? {}) as T) };
  } catch (err) {
    if (err instanceof PlanEditError) return { ok: false, error: err.message };
    if (err instanceof z.ZodError) return { ok: false, error: "That doesn't look right. Check the values and try again." };
    console.error("[plan edit]", err);
    return { ok: false, error: "Couldn't save that change. Please try again." };
  }
}

const Ref = z.string().min(1).max(64);
const Targets = z.object({
  sets: z.number().int().min(1).max(LIMITS.sets).optional(),
  repMin: z.number().int().min(1).max(LIMITS.seconds, TARGET_LIMIT_MESSAGE).optional(),
  repMax: z.number().int().min(1).max(LIMITS.seconds, TARGET_LIMIT_MESSAGE).optional(),
  weight: z.number().min(0).max(LIMITS.weight).nullable().optional(),
}).merge(CardioTarget);

export async function planAddWorkout(raw: { week: number; name: string; copyFromWorkoutId?: string }) {
  const input = z.object({ week: z.number().int().min(1).max(52), name: z.string().max(200), copyFromWorkoutId: Ref.optional() }).parse(raw);
  return edit((scope) => addWorkout(scope, input), undefined, true);
}

export async function planRemoveWorkout(workoutId: string) {
  return edit((scope) => removeWorkout(scope, Ref.parse(workoutId)), undefined, true);
}

/** Add an exercise to a workout. From the logger (`session`), it also goes on that session's list of exercises added. */
export async function planAddExercise(raw: { workoutId: string; slug?: string; exerciseId?: string; session?: boolean } & z.input<typeof Targets>) {
  const input = Targets.extend({ workoutId: Ref, slug: Ref.optional(), exerciseId: Ref.optional(), session: z.boolean().optional() }).refine((v) => v.slug || v.exerciseId).parse(raw);
  return edit(async (scope) => {
    const { aweId } = await addExercise(scope, input);
    if (input.session) await prisma.$transaction((tx) => recordAdded({ clientId: scope.clientId, assignedWorkoutId: input.workoutId, aweId }, tx));
    return { aweId };
  }, input.workoutId, true);
}

export async function planRemoveExercise(raw: { aweId: string; workoutId: string }) {
  const input = z.object({ aweId: Ref, workoutId: Ref }).parse(raw);
  return edit(async (scope) => {
    await removeExercise(scope, input.aweId);
    await forgetAdded({ clientId: scope.clientId, assignedWorkoutId: input.workoutId, aweId: input.aweId });
  }, input.workoutId, true);
}

export async function planSwapExercise(raw: { aweId: string; slug?: string; exerciseId?: string; workoutId: string }) {
  const input = z.object({ aweId: Ref, slug: Ref.optional(), exerciseId: Ref.optional(), workoutId: Ref }).refine((v) => v.slug || v.exerciseId).parse(raw);
  return edit(async (scope) => {
    await swapExercise(scope, input);
    await forgetAdded({ clientId: scope.clientId, assignedWorkoutId: input.workoutId, aweId: input.aweId, swapped: true });
  }, input.workoutId);
}

/**
 * The "Last time you added …" card: add them to this workout only, or to it and every later unfinished one of the same
 * workout. Only someone who makes their own plan (the same rule as adding an exercise).
 */
export async function planAddLastTime(raw: { workoutId: string; fromNowOn: boolean; exerciseIds?: string[] }) {
  const input = z.object({ workoutId: Ref, fromNowOn: z.boolean(), exerciseIds: z.array(Ref).max(LIMITS.exercisesPerWorkout).optional() }).parse(raw);
  return edit((scope) => addLastTime(scope, input), input.workoutId, true);
}

export async function planSetTargets(raw: { aweId: string; workoutId: string } & z.input<typeof Targets>) {
  const input = Targets.extend({ aweId: Ref, workoutId: Ref }).parse(raw);
  return edit((scope) => setTargets(scope, input), input.workoutId, true);
}

/**
 * "Keep for this workout from now on": a superset made (or split) in the logger goes into the plan, for this workout and
 * its later instances not yet logged. Says how many later workouts changed and how many lacked an exercise.
 */
export async function planKeepSuperset(raw: { workoutId: string; aweIds: string[] } | { workoutId: string; split: string }) {
  const input = z
    .union([z.object({ workoutId: Ref, aweIds: z.array(Ref).min(2).max(LIMITS.exercisesPerWorkout) }), z.object({ workoutId: Ref, split: Ref })])
    .parse(raw);
  const grouping = "aweIds" in input ? { kind: "group" as const, aweIds: input.aweIds } : { kind: "split" as const, aweId: input.split };
  return edit((scope) => keepGrouping(scope, { workoutId: input.workoutId, ...grouping }), input.workoutId, true);
}

export async function planSetWorkoutNote(raw: { workoutId: string; text: string }) {
  const input = z.object({ workoutId: Ref, text: z.string().max(LIMITS.note * 2) }).parse(raw);
  return edit((scope) => setWorkoutNote(scope, input.workoutId, input.text), input.workoutId, true);
}

export async function planSetNote(text: string) {
  return edit((scope) => setPlanNote(scope, z.string().max(LIMITS.note * 2).parse(text)), undefined, true);
}

/**
 * My training: start one of the coach's own library programs as their plan,
 * exactly as written. Only the coach's own profile can do this: a client's
 * plan comes from their coach.
 */
export async function startMyProgram(raw: { programId: string; startDate: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const session = await auth();
  const identity = await athleteIdentity(session?.user);
  if (!identity?.isCoach) return { ok: false, error: "Only a coach can use their library for their own training." };
  const input = z.object({ programId: z.string().min(1).max(64), startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(raw);
  if (!input.success) return { ok: false, error: "Choose a program and a start date." };

  const program = await prisma.program.findFirst({ where: { id: input.data.programId, workspaceId: identity.workspaceId, deletedAt: null }, select: { id: true } });
  if (!program) return { ok: false, error: "That program isn't in your library." };

  try {
    const assignment = await assignProgram(identity.workspaceId, program.id, identity.clientId, new Date(`${input.data.startDate}T00:00:00`));
    // It's the plan now; an earlier one is finished (its history stays).
    await prisma.programAssignment.updateMany({
      where: { clientId: identity.clientId, workspaceId: identity.workspaceId, status: "ACTIVE", NOT: { id: assignment.id } },
      data: { status: "COMPLETED" },
    });
  } catch (err) {
    console.error("[my program]", err);
    return { ok: false, error: "Couldn't start that program. Please try again." };
  }
  refresh();
  return { ok: true };
}


/** A finished session's sets for the read-only summary: each exercise with what was done, in the order it was done. */
/** What a History day shows for a session: each exercise's sets, and the session's notes by author ("Coach", "You"). */
export type SessionSummary = { lines: Array<{ name: string; sets: string }>; notes?: Array<{ label: string; text: string }>; /** Sets logged, and the session's length when it was written down (the mini summary on the Plan calendar). */ setCount?: number; minutes?: number | null; date?: string };

export async function sessionSummary(workoutLogId: string): Promise<SessionSummary | null> {
  const { clientId } = await requireAthlete();
  const id = z.string().min(1).max(64).parse(workoutLogId);
  return buildSessionSummary({ id, clientId }, "You");
}

/**
 * Delete one of your own logged sessions (from the Plan calendar's mini summary): the session, its sets, its notes. Only your
 * own; anything else is "not found". The plan workout goes back to scheduled by itself.
 */
export async function deleteMySession(raw: { workoutLogId: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = await requireAthlete();
  const parsed = z.object({ workoutLogId: z.string().min(1).max(64) }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That session isn't there." };
  const log = await prisma.workoutLog.findFirst({ where: { id: parsed.data.workoutLogId, clientId }, select: { id: true } });
  if (!log) return { ok: false, error: "That session isn't there." };
  await prisma.$transaction((tx) => deleteSessionRows(tx, log.id));
  refresh();
  return { ok: true };
}

/**
 * Change the calendar day one of your own sessions is on (Tuesday's workout was really done on Wednesday). Only the day moves:
 * its plan day, sets and notes stay, and the time of day it was finished and its length are kept. Not into the future.
 */
export async function changeMySessionDate(raw: { workoutLogId: string; day: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = await requireAthlete();
  const parsed = z.object({ workoutLogId: z.string().min(1).max(64), day: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "Pick a date." };
  const r = await moveSessionDate({ clientId, ...parsed.data, timeZone: safeTimeZone(cookies().get(TZ_COOKIE)?.value) });
  if (!r.ok) return { ok: false, error: r.error };
  refresh();
  return { ok: true };
}

/**
 * This session's sets as they are now (for the logger to bring itself up to date when it opens: the page it opened from may
 * be an old copy). Only the signed-in athlete's own workout. Null when there is nothing to read.
 */
export async function freshLoggerSets(raw: { assignedWorkoutId: string }): Promise<{ sets: Record<string, LoggerSet[]> } | null> {
  await requireAthlete();
  const parsed = z.object({ assignedWorkoutId: z.string().min(1).max(64) }).safeParse(raw);
  if (!parsed.success) return null;
  const data = await getLoggerData(parsed.data.assignedWorkoutId);
  return data ? { sets: Object.fromEntries(data.exercises.map((e) => [e.aweId, e.sets])) } : null;
}

/**
 * Move one of your own logged sessions to another day of your plan. The session keeps the date it was really done; its sets and
 * notes go with it (the sets re-pointed at the same lifts in the new workout, kept even where the new workout lacks the lift).
 * Only a free day (no session on it) of your own plan; the old day goes back to scheduled, and up next follows by itself.
 */
export async function reassignMySession(raw: { workoutLogId: string; toAssignedWorkoutId: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const { clientId } = await requireAthlete();
  const parsed = z.object({ workoutLogId: z.string().min(1).max(64), toAssignedWorkoutId: z.string().min(1).max(64) }).safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That day isn't there." };
  const { workoutLogId, toAssignedWorkoutId } = parsed.data;
  const log = await prisma.workoutLog.findFirst({
    where: { id: workoutLogId, clientId },
    select: { id: true, assignedWorkoutId: true, source: true, sets: { select: { id: true, exerciseId: true } }, assignedWorkout: { select: { loggedBy: true } } },
  });
  if (!log) return { ok: false, error: "That session isn't there." };
  if (log.assignedWorkoutId === toAssignedWorkoutId) return { ok: false, error: "It's already on that day." };
  const target = await prisma.assignedWorkout.findFirst({
    where: { id: toAssignedWorkoutId, programAssignment: { clientId }, status: { not: "SKIPPED" }, workoutLog: { is: null } },
    select: { id: true, exercises: { select: { id: true, exerciseId: true } }, programAssignment: { select: { sourceProgram: { select: { isTemplate: true } } } } },
  });
  if (!target) return { ok: false, error: "That day already has a session, or isn't part of your plan." };
  const moves = remapSets(log.sets, target.exercises);
  const sets = log.sets.length;
  await prisma.$transaction(async (tx) => {
    for (const m of moves) await tx.setLog.update({ where: { id: m.setId }, data: { assignedWorkoutExerciseId: m.assignedWorkoutExerciseId } });
    await tx.workoutLog.update({
      where: { id: log.id },
      data: { assignedWorkoutId: target.id, ...(log.source === "OFF_PLAN" ? { source: planSessionSource(target.programAssignment.sourceProgram) } : {}) },
    });
    if (log.assignedWorkout) {
      // Who finished it goes with the session.
      await tx.assignedWorkout.update({ where: { id: target.id }, data: { loggedBy: log.assignedWorkout.loggedBy } });
      await tx.assignedWorkout.update({ where: { id: log.assignedWorkoutId! }, data: { loggedBy: "TRAINER" } });
    }
    // Nothing is lost on the way: the same sets, still on this session.
    if ((await tx.setLog.count({ where: { workoutLogId: log.id } })) !== sets) throw new Error("A set went missing; nothing was moved.");
  });
  refresh();
  return { ok: true };
}

/** What a tap on a heatmap day opens: that day's finished sessions, newest first. Own data only; days are read in the athlete's zone. */
export async function historyDaySessions(day: string): Promise<CalendarSession[]> {
  await requireAthlete();
  const d = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).parse(day);
  const { getHistory } = await import("@/lib/athlete/data");
  const cal = await getHistory();
  return cal.kind === "grid" ? (cal.byDay[d] ?? []) : [];
}

/** The plan's days for "Reassign to…" when it is opened from History (which doesn't carry the plan): by week, with this session's own day and the logged ones marked. */
export async function reassignSlots(workoutLogId: string): Promise<Array<{ week: number; slots: Slot[] }>> {
  const { clientId } = await requireAthlete();
  const id = z.string().min(1).max(64).parse(workoutLogId);
  const log = await prisma.workoutLog.findFirst({ where: { id, clientId }, select: { assignedWorkoutId: true } });
  if (!log?.assignedWorkoutId) return [];
  const { getPlanOverview } = await import("@/lib/athlete/data");
  const plan = await getPlanOverview();
  return plan ? slotsByWeek(plan.workouts, log.assignedWorkoutId) : [];
}

/**
 * What the Log button on Today can offer right now: a plan session that was started and not finished, to continue. The one
 * started today first (the same rule as Today's Resume and opening the app); failing that, the newest unfinished plan
 * session from any day, as before, even one on a plan that has since been replaced. Own data only. (The running challenge
 * is known to the page already.)
 */
export async function logOptions(): Promise<{ inProgress: { id: string; name: string } | null }> {
  const { clientId } = await requireAthlete();
  const today = await sessionInProgress(clientId, safeTimeZone(cookies().get(TZ_COOKIE)?.value));
  if (today) return { inProgress: { id: today.id, name: today.name } };
  const older = await prisma.workoutLog.findFirst({
    where: { clientId, completedAt: null, assignedWorkoutId: { not: null }, sets: { some: {} }, assignedWorkout: { status: { not: "SKIPPED" } } },
    orderBy: { date: "desc" },
    select: { assignedWorkoutId: true, assignedWorkout: { select: { name: true } } },
  });
  return { inProgress: older?.assignedWorkoutId ? { id: older.assignedWorkoutId, name: older.assignedWorkout?.name ?? "Workout" } : null };
}

/**
 * The Plan calendar's off-plan sessions for a few weeks (it holds the visible week and one either side, and asks for more
 * on Prev and Next): the days from `from` up to but not including `to`, at most 8 weeks at a time. Only the signed-in athlete's own.
 */
export async function offPlanSessionsBetween(raw: unknown): Promise<import("@/lib/plan/off-plan").OffPlanSession[]> {
  const { clientId, workspaceId } = await requireAthlete();
  const p = z.object({ from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/), to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).parse(raw);
  if (p.to <= p.from || Date.parse(p.to) - Date.parse(p.from) > 56 * 86_400_000) return [];
  const { loadOffPlanSessions } = await import("@/lib/plan/off-plan-load");
  return loadOffPlanSessions({ clientId, workspaceId, timeZone: safeTimeZone(cookies().get(TZ_COOKIE)?.value), from: p.from, to: p.to });
}
