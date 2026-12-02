/**
 * Rehearsal on a real database (a throwaway athlete): cardio in the logger. saveSet keeps a cardio set's distance, level and
 * the exercise's note in their own columns (never in weight); a note typed before any set never starts a session; "Last time"
 * is the same machine's own; and none of it reaches the weight lifted or the coach's "ever weighted".
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/sessions/cardio-set.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/auth", () => ({ auth: async () => (current.user ? { user: current.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {}, unstable_cache: <T,>(fn: T) => fn }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: () => undefined }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const DAY = 86_400_000;

describe.skipIf(!process.env.ATLAS_DB_TEST)("cardio sets in the logger", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";
  let clientId = "";
  const ids: Record<string, string> = {};
  const workouts: string[] = [];
  const awes: Array<Record<string, string>> = [];
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    const { createPlanForClient } = await import("@/lib/plan/persist");
    const { DEMO_PREFS } = await import("@/lib/guest");
    ws = (await prisma.workspace.create({ data: { name: "cardio test" }, select: { id: true } })).id;
    const user = (await prisma.user.create({ data: { email: `${tag}-sam@guest.atlas.app`, name: "Sam", role: "CLIENT", workspaceId: ws }, select: { id: true } })).id;
    clientId = (
      await prisma.clientProfile.create({
        data: { workspaceId: ws, userId: user, fullName: "Sam Lee", status: "ACTIVE", goalTargets: { athlete: { prefs: DEMO_PREFS, demo: false } } },
        select: { id: true },
      })
    ).id;
    await createPlanForClient({ workspaceId: ws, clientId, prefs: DEMO_PREFS, startDate: new Date(Date.now() - 7 * DAY) });
    const ex = (key: string, name: string, equipment: string) =>
      prisma.exercise
        .create({ data: { workspaceId: ws, name, slug: `${tag}-${key}`, movementPattern: "LOCOMOTION", primaryMuscles: [], secondaryMuscles: [], equipment, instructions: [] }, select: { id: true } })
        .then((r) => (ids[key] = r.id));
    await ex("tread", "Treadmill", "machine");
    await ex("bike", "Assault Bike", "machine");
    await ex("squat", "Barbell Back Squat", "barbell");
    const rows = await prisma.assignedWorkout.findMany({ where: { programAssignment: { clientId } }, orderBy: { order: "asc" }, take: 2, select: { id: true } });
    for (const w of rows) {
      workouts.push(w.id);
      const timed = [{ setNumber: 1, unit: "secs", repMin: 1200, repMax: 1200, weight: null }];
      const add = (exerciseId: string, order: number, prescribedSets: unknown, mode: "STRENGTH" | "CARDIO" = "STRENGTH") =>
        prisma.assignedWorkoutExercise.create({ data: { workspaceId: ws, assignedWorkoutId: w.id, exerciseId, order, prescribedSets: prescribedSets as object, mode, activity: mode === "CARDIO" ? "OTHER" : null }, select: { id: true } }).then((r) => r.id);
      awes.push({
        tread: await add(ids.tread, 100, timed, "CARDIO"),
        bike: await add(ids.bike, 101, timed),
        squat: await add(ids.squat, 102, [1, 2].map((n) => ({ setNumber: n, repMin: 5, repMax: 5, weight: 185 }))),
      });
    }
    current.user = { id: user, role: "CLIENT", workspaceId: ws, clientProfileId: clientId };
  }, 120_000);

  afterAll(async () => {
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    if (ws) await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
  }, 60_000);

  it("a note typed before any set never creates a session", async () => {
    const { saveSet } = await import("@/lib/actions/athlete");
    const before = await prisma.workoutLog.count({ where: { clientId } });
    await expect(saveSet({ assignedWorkoutId: workouts[0], aweId: awes[0].tread, setNumber: 1, weight: null, reps: 1200, done: false, note: "Knee felt fine" })).rejects.toThrow();
    expect(await prisma.workoutLog.count({ where: { clientId } })).toBe(before);
    expect(await prisma.workoutLog.count({ where: { assignedWorkoutId: workouts[0] } })).toBe(0);
  });

  it("round-trips distance, level and the note in their own columns; weight stays empty", async () => {
    const { saveSet, finishWorkout } = await import("@/lib/actions/athlete");
    const { getLoggerData, loadProgress } = await import("@/lib/athlete/data");
    const w = workouts[0];
    const t = await saveSet({ assignedWorkoutId: w, aweId: awes[0].tread, setNumber: 1, weight: 135, reps: 1200, done: true, distanceM: 3218.69, level: 3.04, note: "  Incline 3 felt easy  " });
    const b = await saveSet({ assignedWorkoutId: w, aweId: awes[0].bike, setNumber: 1, weight: null, reps: 900, done: true, level: 8, distanceM: 5000 });
    await saveSet({ assignedWorkoutId: w, aweId: awes[0].squat, setNumber: 1, weight: 185, reps: 5, done: true, level: 9, distanceM: 100, note: "Bar speed good" });
    const tread = await prisma.setLog.findUniqueOrThrow({ where: { id: t.setLogId }, select: { weight: true, reps: true, distanceM: true, level: true, note: true, rpe: true, bandColor: true } });
    expect(tread).toEqual({ weight: null, reps: 1200, distanceM: 3219, level: 3, note: "Incline 3 felt easy", rpe: null, bandColor: null });
    const bike = await prisma.setLog.findUniqueOrThrow({ where: { id: b.setLogId }, select: { level: true, distanceM: true, note: true } });
    expect(bike).toEqual({ level: 8, distanceM: 5000, note: null });
    // A strength set never takes distance or level, but does take the note.
    const squat = await prisma.setLog.findFirstOrThrow({ where: { assignedWorkoutExerciseId: awes[0].squat }, select: { weight: true, level: true, distanceM: true, note: true } });
    expect(squat).toEqual({ weight: 185, level: null, distanceM: null, note: "Bar speed good" });

    // A note-only edit on a saved set: the note moves, nothing else does, and no second session appears.
    await saveSet({ assignedWorkoutId: w, aweId: awes[0].tread, setNumber: 1, weight: null, reps: 1200, done: true, setLogId: t.setLogId, distanceM: 3219, level: 3, note: "Incline 3, then 4" });
    expect((await prisma.setLog.findUniqueOrThrow({ where: { id: t.setLogId }, select: { note: true } })).note).toBe("Incline 3, then 4");
    expect(await prisma.workoutLog.count({ where: { assignedWorkoutId: w } })).toBe(1);

    // The logger reads them back.
    const data = (await getLoggerData(w))!;
    const tr = data.exercises.find((e) => e.aweId === awes[0].tread)!;
    expect(tr.cardio).toMatchObject({ machine: true, levelLabel: "Incline" });
    expect(tr.loaded).toBe(false);
    expect(tr.needsWeight).toBe(false);
    expect(tr.sets[0]).toMatchObject({ reps: 1200, distanceM: 3219, level: 3, weight: null });
    expect(tr.myNote).toBe("Incline 3, then 4");
    expect(data.exercises.find((e) => e.aweId === awes[0].squat)!.cardio).toBeNull();

    await finishWorkout({ assignedWorkoutId: w, durationMin: 40 });
    // Weight lifted: only the squat (185 × 5), whatever the level or distance on the machines.
    const progress = await loadProgress({ clientId, workspaceId: ws, plan: null, selfServe: true, timeZone: "UTC" });
    expect(progress.totals.volume).toBe(925);
    expect(progress.exercises.find((e) => e.exerciseId === ids.bike)?.loaded ?? false).toBe(false);
  });

  it("the next session's Last time is each machine's own, and the coach's read has the same values", async () => {
    const { getLoggerData } = await import("@/lib/athlete/data");
    const { lastPerformanceFor } = await import("./last-time");
    const data = (await getLoggerData(workouts[1]))!;
    const by = (aweId: string) => data.exercises.find((e) => e.aweId === aweId)!;
    expect(by(awes[1].tread).lastTime).toEqual({ seconds: 1200, distanceM: 3219, level: 3, note: "Incline 3, then 4" });
    expect(by(awes[1].bike).lastTime).toEqual({ seconds: 900, distanceM: 5000, level: 8, note: null });
    expect(by(awes[1].squat).lastTime).toEqual({ seconds: null, distanceM: null, level: null, note: "Bar speed good" });
    const coach = await lastPerformanceFor({ clientId, exerciseIds: [ids.tread, ids.bike, ids.squat], excludeAssignedWorkoutId: workouts[1] });
    expect(coach.sets.get(ids.tread)?.[0]).toMatchObject({ reps: 1200, distanceM: 3219, level: 3, note: "Incline 3, then 4" });
    expect(coach.sets.get(ids.bike)?.[0]).toMatchObject({ level: 8 });
    // Level is never a weight: the machines are not "weighted"; the squat is.
    expect(coach.weighted.has(ids.bike)).toBe(false);
    expect(coach.weighted.has(ids.tread)).toBe(false);
    expect(coach.weighted.has(ids.squat)).toBe(true);
  });
});
