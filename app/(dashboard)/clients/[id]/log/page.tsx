import { notFound, redirect } from "next/navigation";
import { lastNotesFor, lastPerformanceFor } from "@/lib/sessions/last-time";
import { DONE, planWorkoutStatus } from "@/lib/sessions/status";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { suggestNext, type LoadType, type ProgressionSuggestion } from "@/lib/progression";
import WorkoutLogger from "./WorkoutLogger";
import { PlanNotLive } from "./PlanNotLive";
import { pictureFor, type Picture } from "@/lib/exercises/pictures";
import { blobConfigured, mediaPictures } from "@/lib/exercises/media";
import { addedOffer } from "@/lib/sessions/added-store";
import { startImplements, type Bells } from "@/lib/exercises/implements";
import { CATALOG_BY_SLUG } from "@/lib/plan/catalog";
import { timedHasLoad } from "@/lib/plan/timed";
import { needsWeight } from "@/lib/sessions/check-all";
import { cardioInfo, weightFields } from "@/lib/sessions/cardio-set";
import type { CardioInfo } from "@/lib/athlete/cardio-fields";

// ── Types ──────────────────────────────────────────────────────────────────────

export type PrescribedSet = {
  setNumber: number;
  weight: number | null;
  unit?: "reps" | "secs"; // "secs" for holds; undefined = reps (legacy)
  repMin: number;
  repMax: number;
  rpe: number | null;
  restSeconds: number | null;
  notes: string;
};

export type PrevSet = {
  weight: number | null;
  bandColor: string | null;
  reps: number | null;
  rpe: number | null;
  note: string | null;
  /** A cardio set: metres covered, and the machine's level or incline. */
  distanceM?: number | null;
  level?: number | null;
};

export type LoggerExercise = {
  aweId: string;
  exerciseId: string;
  name: string;
  movementPattern: string;
  /** The coach's note on this exercise (it says what a timed one is: a hold, steady cardio). */
  notes: string | null;
  section: string | null; // "warmup" | "block_a" | "block_b" | "finisher" | null
  prescribedSets: PrescribedSet[];
  lastSets: Array<{
    weight: number | null;
    reps: number | null;
    rpe: number | null;
    completed: boolean;
    distanceM?: number | null;
    level?: number | null;
    note?: string | null;
  }>;
  /** Sets logged in the previous occurrence of this same workout (e.g. Week 1 when currently in Week 2). */
  prevWorkoutSets: PrevSet[];
  lastNote: string | null;
  suggestion: ProgressionSuggestion;
  /** A dumbbell or kettlebell: what a new set starts at (2 = per hand), from the client's last choice or the catalog. Null otherwise. */
  implements: Bells | null;
  /** A blank weight is asked about before a tick (lib/sessions/check-all needsWeight; the athlete logger's rule). */
  needsWeight: boolean;
  /** What the movement looks like, when the library has it. */
  picture: Picture | null;
  /** Logged as cardio (lib/sessions/cardio-set cardioInfo): distance and, on a machine, a level or incline beside the time. */
  cardio: CardioInfo | null;
};

export type ExistingSetLog = {
  id: string;
  exerciseId: string | null;
  assignedWorkoutExerciseId: string | null;
  setNumber: number;
  weight: number | null;
  bandColor: string | null;
  reps: number | null;
  rpe: number | null;
  note: string | null;
  completed: boolean;
  implements: number | null;
  distanceM: number | null;
  level: number | null;
};

// ── Helpers ────────────────────────────────────────────────────────────────────

function getLoadType(movementPattern: string, equipment: string): LoadType {
  const lower = ["SQUAT", "HINGE", "LUNGE", "LOCOMOTION"];
  if (equipment?.toLowerCase() === "bodyweight") return "bodyweight";
  if (lower.includes(movementPattern)) return "lower";
  return "upper";
}

// ── Page (Server Component) ────────────────────────────────────────────────────

export default async function LogPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ workoutId?: string }>;
}) {
  // ── Group 1: auth + route params resolve in parallel ─────────────────────────
  const [session, { id: clientId }, { workoutId }] = await Promise.all([
    auth(),
    params,
    searchParams,
  ]);
  const workspaceId = session?.user?.workspaceId;
  if (!workspaceId) redirect("/login");

  // ── Group 2: client profile + target workout — independent of each other ─────
  const workoutWhere = workoutId
    ? { id: workoutId, programAssignment: { clientId, workspaceId } }
    : {
        programAssignment: {
          clientId,
          workspaceId,
          status: "ACTIVE" as const,
        },
        status: "PLANNED" as const,
        NOT: DONE,
      };

  const [client, assignedWorkout] = await Promise.all([
    prisma.clientProfile.findFirst({
      where: { id: clientId, workspaceId, deletedAt: null },
      select: { id: true, fullName: true, primaryGoal: true },
    }),
    prisma.assignedWorkout.findFirst({
      where: workoutWhere,
      orderBy: workoutId ? undefined : { scheduledDate: "asc" },
      include: {
        exercises: {
          orderBy: { order: "asc" },
          include: {
            exercise: {
              select: {
                id: true,
                name: true,
                slug: true,
                movementPattern: true,
                equipment: true,
                gifUrl: true,
              },
            },
          },
        },
        workoutLog: { select: { completedAt: true } },
        programAssignment: {
          select: {
            name: true,
            startDate: true,
            sourceProgram: {
              select: { goalTags: true },
            },
          },
        },
      },
    }),
  ]);
  if (!client) notFound();

  // ── No workout to log ───────────────────────────────────────────────────────
  if (!assignedWorkout) {
    // No live plan: offer the newest draft (a sheet just uploaded, say), or the Plan tab.
    const draft = await prisma.programAssignment.findFirst({
      where: { clientId, workspaceId, status: "PAUSED" },
      orderBy: { createdAt: "desc" },
      select: { id: true, name: true, startDate: true },
    });
    return (
      <PlanNotLive
        clientId={clientId}
        firstName={client.fullName.split(" ")[0]}
        draft={draft ? { id: draft.id, name: draft.name, startDate: draft.startDate.toISOString().slice(0, 10) } : null}
      />
    );
  }

  // ── Group 3: everything that depends on assignedWorkout, all independent of each other ─
  // sourceExercises: section fallback for old data; prevWorkout: "last time" reference;
  // availableWorkouts: day-picker; existingLog: resume support.
  const anyMissingSection = assignedWorkout.exercises.some((e) => e.section == null);

  // "Last time", notes and the coach's own pictures for every exercise ride in the same round:
  // one query each, not a few per exercise (lib/sessions/last-time).
  const exerciseIds = assignedWorkout.exercises.map((e) => e.exerciseId);
  const [sourceExercisesRaw, prevWorkout, availableWorkouts, existingLog, lastTime, lastNoteById, own, lastAdded] =
    await Promise.all([
      // (a) Source section fallback — only fetch if any section is null
      anyMissingSection && assignedWorkout.sourceWorkoutId
        ? prisma.workoutExercise.findMany({
            where: { workoutId: assignedWorkout.sourceWorkoutId },
            select: { order: true, section: true },
          })
        : Promise.resolve([] as Array<{ order: number; section: string | null }>),

      // (b) The last time this day was done in this plan ("Day 1" last week). Matched by
      // name as well as template: a plan read from a sheet has a template per week.
      prisma.assignedWorkout.findFirst({
            where: {
              programAssignmentId: assignedWorkout.programAssignmentId,
              ...(assignedWorkout.sourceWorkoutId ? { OR: [{ sourceWorkoutId: assignedWorkout.sourceWorkoutId }, { name: assignedWorkout.name }] } : { name: assignedWorkout.name }),
              ...DONE,
              scheduledDate: { lt: assignedWorkout.scheduledDate },
            },
            orderBy: { scheduledDate: "desc" },
            select: {
              workoutLog: {
                select: {
                  sets: {
                    where: { completed: true },
                    orderBy: { setNumber: "asc" },
                    select: {
                      exerciseId: true,
                      weight: true,
                      bandColor: true,
                      reps: true,
                      rpe: true,
                      note: true,
                      distanceM: true,
                      level: true,
                    },
                  },
                },
              },
            },
          }),

      // (c) All workouts for the day-picker (PLANNED + LOGGED + SKIPPED)
      prisma.assignedWorkout.findMany({
        where: { programAssignment: { clientId, workspaceId, status: "ACTIVE" } },
        orderBy: { order: "asc" },
        select: {
          id: true,
          name: true,
          scheduledDate: true,
          status: true,
          workoutLog: { select: { completedAt: true } },
          _count: { select: { exercises: true } },
        },
      }),

      // (d) Existing partial session (resume support)
      prisma.workoutLog.findUnique({
        where: { assignedWorkoutId: assignedWorkout.id },
        select: {
          id: true,
          date: true,
          sets: {
            orderBy: { createdAt: "asc" },
            select: {
              id: true,
              exerciseId: true,
              assignedWorkoutExerciseId: true,
              setNumber: true,
              weight: true,
              bandColor: true,
              reps: true,
              rpe: true,
              note: true,
              completed: true,
              implements: true,
              distanceM: true,
              level: true,
            },
          },
        },
      }),

      // (e) Last time and the newest note, for every exercise at once. The session being logged is never "last time".
      lastPerformanceFor({ clientId, exerciseIds, excludeAssignedWorkoutId: assignedWorkout.id }),
      lastNotesFor({ clientId, workspaceId, exerciseIds }),

      // (f) The coach's own photos and clips (they win over the library's).
      mediaPictures(workspaceId, assignedWorkout.exercises.map((e) => ({ exerciseId: e.exerciseId, name: e.exercise.name }))),

      // (g) "Last time you added …": what the last session of this workout added and today's doesn't have.
      addedOffer({ clientId, workout: { ...assignedWorkout, done: assignedWorkout.workoutLog?.completedAt != null, exerciseIds } }),
    ]);

  // Build section lookup from source exercises
  const sourceSectionByOrder = new Map<number, string | null>();
  for (const ex of sourceExercisesRaw) {
    sourceSectionByOrder.set(ex.order, ex.section ?? null);
  }

  // Build prev-workout sets lookup
  const prevWorkoutSetsByExercise: Record<string, PrevSet[]> = {};
  for (const set of prevWorkout?.workoutLog?.sets ?? []) {
    if (!set.exerciseId) continue;
    (prevWorkoutSetsByExercise[set.exerciseId] ??= []).push({
      weight: set.weight,
      bandColor: set.bandColor,
      reps: set.reps,
      rpe: set.rpe,
      note: set.note,
      distanceM: set.distanceM,
      level: set.level,
    });
  }

  // ── Per-exercise: last performance + note + suggestion (already parallel) ───
  const goal = client.primaryGoal ?? "general";

  const exercises: LoggerExercise[] = assignedWorkout.exercises.map((awe) => {
      const lastSets = lastTime.sets.get(awe.exerciseId) ?? [];
      const lastNote = lastNoteById.get(awe.exerciseId) ?? null;

      const prescribedSets = awe.prescribedSets as PrescribedSet[];
      const prescribedReps = prescribedSets[0]?.repMax ?? 10;
      const loadType = getLoadType(
        awe.exercise.movementPattern,
        awe.exercise.equipment
      );

      const suggestion = suggestNext({
        lastSets,
        prescribedReps,
        goal,
        exerciseLoadType: loadType,
      });

      const section = awe.section ?? sourceSectionByOrder.get(awe.order) ?? null;

      // Asked for a weight or not, decided as the athlete's logger does (lib/athlete/data.ts).
      const cat = CATALOG_BY_SLUG[awe.exercise.slug];
      const everWeighted = lastTime.weighted.has(awe.exerciseId) || (prevWorkoutSetsByExercise[awe.exerciseId] ?? []).some((x) => (x.weight ?? 0) > 0);
      const prescribedWeight = prescribedSets.some((p) => typeof p.weight === "number" && p.weight > 0);
      const bodyweight = cat ? cat.tool === "bodyweight" : /body ?only|bodyweight|n\/?a/i.test(awe.exercise.equipment) && !everWeighted;
      const loaded =
        !bodyweight &&
        (prescribedSets[0]?.unit !== "secs" || timedHasLoad({ name: awe.exercise.name, equipment: awe.exercise.equipment, tool: cat?.tool, prescribedWeight, everLoaded: everWeighted }));

      // A cardio machine, run or walk: no weight is asked for, and distance and level sit beside the time.
      const cardio = cardioInfo({ mode: awe.mode, activity: awe.activity, unit: prescribedSets[0]?.unit === "secs" ? "secs" : "reps", name: awe.exercise.name });
      return {
        aweId: awe.id,
        exerciseId: awe.exerciseId,
        name: awe.exercise.name,
        movementPattern: awe.exercise.movementPattern,
        notes: awe.notes ?? null,
        section,
        prescribedSets,
        lastSets,
        prevWorkoutSets: prevWorkoutSetsByExercise[awe.exerciseId] ?? [],
        lastNote,
        suggestion,
        implements: startImplements(awe.exercise, lastTime.implements.get(awe.exerciseId)),
        needsWeight: weightFields(cardio, { loaded, needsWeight: needsWeight({ loaded, name: awe.exercise.name, equipment: awe.exercise.equipment, tool: cat?.tool, prescribedWeight, everWeighted }) }).needsWeight,
        cardio,
        picture: own.get(awe.exerciseId) ?? pictureFor({ name: awe.exercise.name, gifUrl: awe.exercise.gifUrl }),
      };
    });

  return (
    <WorkoutLogger
      ownerId={session?.user?.id ?? ""}
      uploadsEnabled={blobConfigured()}
      workspaceId={workspaceId}
      key={assignedWorkout.id}
      clientId={clientId}
      clientName={client.fullName}
      assignedWorkoutId={assignedWorkout.id}
      assignmentId={assignedWorkout.programAssignmentId}
      workoutName={assignedWorkout.name}
      scheduledDate={assignedWorkout.scheduledDate.toISOString()}
      completed={planWorkoutStatus(assignedWorkout.status, assignedWorkout.workoutLog) === "LOGGED"}
      sessionDate={existingLog ? existingLog.date.toISOString().slice(0, 10) : null}
      assignmentStartDate={assignedWorkout.programAssignment.startDate.toISOString()}
      exercises={exercises}
      existingWorkoutLogId={existingLog?.id ?? null}
      existingSetLogs={(existingLog?.sets ?? []) as ExistingSetLog[]}
      lastAdded={lastAdded}
      availableWorkouts={availableWorkouts.map((w) => ({
        id: w.id,
        name: w.name,
        scheduledDate: w.scheduledDate.toISOString(),
        exerciseCount: w._count.exercises,
        status: planWorkoutStatus(w.status, w.workoutLog),
      }))}
    />
  );
}
