/**
 * "What did you do?" end to end with the real AI (it costs a few cents): each sentence is read, matched for the
 * person, saved by Start logging as any off-plan session, and found where sessions are listed.
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 ATLAS_AI_TEST=1 npx vitest run lib/workout-prompt/prompt-log.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/auth", () => ({ auth: async () => (current.user ? { user: current.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: () => undefined }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

describe.skipIf(!process.env.ATLAS_DB_TEST || !process.env.ATLAS_AI_TEST)("logging a workout by describing it", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";
  let clientId = "";
  let userId = "";
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const today = new Date().toISOString().slice(0, 10);
  const client = () => ({ id: clientId, workspaceId: ws });
  const exercisesBefore = async () => prisma.exercise.count({ where: { workspaceId: ws } });

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    ws = (await prisma.workspace.create({ data: { name: "prompt log test" }, select: { id: true } })).id;
    userId = (await prisma.user.create({ data: { email: `${tag}-pat@example.test`, name: "Pat", role: "CLIENT", workspaceId: ws }, select: { id: true } })).id;
    clientId = (await prisma.clientProfile.create({ data: { workspaceId: ws, userId, fullName: "Pat Test", status: "ACTIVE" }, select: { id: true } })).id;
    current.user = { id: userId, role: "CLIENT", workspaceId: ws, clientProfileId: clientId, email: `${tag}-pat@example.test` };
  });
  afterAll(async () => {
    if (!ws) return;
    await prisma.setLog.deleteMany({ where: { workoutLog: { clientId } } });
    await prisma.sessionNote.deleteMany({ where: { clientId } }).catch(() => {});
    await prisma.milestone.deleteMany({ where: { clientId } }).catch(() => {});
    await prisma.workoutLog.deleteMany({ where: { clientId } });
    await prisma.clientProfile.deleteMany({ where: { workspaceId: ws } });
    await prisma.exercise.deleteMany({ where: { workspaceId: ws } });
    await prisma.usageLog.deleteMany({ where: { workspaceId: ws } });
    await prisma.user.deleteMany({ where: { workspaceId: ws } });
    await prisma.workspace.delete({ where: { id: ws } });
  });

  const saved = async (sessionId: string) =>
    prisma.workoutLog.findUniqueOrThrow({ where: { id: sessionId }, select: { source: true, title: true, durationMin: true, completedAt: true, clientId: true, sets: { orderBy: [{ createdAt: "asc" }], select: { weight: true, reps: true, exercise: { select: { name: true } } } } } });

  it("45-minute bike ride: cardio, 45 min, saved with no sets", async () => {
    const { parseWorkoutPrompt } = await import("./parse");
    const { logParsedWorkout } = await import("@/lib/actions/prompt-log");
    const r = await parseWorkoutPrompt("45-minute bike ride", client());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    console.log("bike:", JSON.stringify(r.workout));
    expect(r.workout).toMatchObject({ type: "cardio", durationMin: 45, exercises: [] });
    const s = await logParsedWorkout(r.workout, today);
    expect(s.ok).toBe(true);
    const row = await saved((s as { sessionId: string }).sessionId);
    expect(row).toMatchObject({ source: "OFF_PLAN", durationMin: 45, clientId, sets: [] });
    expect(row.completedAt).not.toBeNull();
  }, 60_000);

  it("3 rounds of burpees, box jumps and kettlebell swings: a circuit, 3 sets each, reps asked for, nothing created by reading", async () => {
    const { parseWorkoutPrompt } = await import("./parse");
    const { logParsedWorkout } = await import("@/lib/actions/prompt-log");
    const before = await exercisesBefore();
    const r = await parseWorkoutPrompt("3 rounds of burpees, box jumps and kettlebell swings", client());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    console.log("circuit:", JSON.stringify(r.workout));
    expect(r.workout.type).toBe("circuit");
    expect(r.workout.rounds).toBe(3);
    expect(r.workout.exercises).toHaveLength(3);
    for (const e of r.workout.exercises) expect(e.sets).toHaveLength(3);
    expect(r.workout.missingReps).toBe(true);
    expect(await exercisesBefore()).toBe(before); // reading wrote nothing
    // Start logging can't save it without reps; the logger adds them (as Edit would), then it saves.
    expect(await logParsedWorkout(r.workout, today)).toEqual({ ok: false, error: "Add the reps, then Save." });
    const filled = { ...r.workout, missingReps: false, exercises: r.workout.exercises.map((e) => ({ ...e, sets: e.sets.map((s) => ({ ...s, reps: s.reps ?? 10 })) })) };
    const s = await logParsedWorkout(filled, today);
    expect(s.ok).toBe(true);
    const row = await saved((s as { sessionId: string }).sessionId);
    expect(row.sets).toHaveLength(9);
    console.log("circuit saved as:", Array.from(new Set(row.sets.map((x) => x.exercise?.name))).join(", "));
  }, 60_000);

  it("bench 185x8 190x6 195x4 and skullcrushers 3x12: each set as said, the person's own lifts", async () => {
    const { parseWorkoutPrompt } = await import("./parse");
    const { logParsedWorkout } = await import("@/lib/actions/prompt-log");
    const r = await parseWorkoutPrompt("bench 185x8 190x6 195x4 and skullcrushers 3x12", client());
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    console.log("bench:", JSON.stringify(r.workout));
    expect(r.workout.type).toBe("strength");
    const [bench, skull] = r.workout.exercises;
    expect(bench.name).toMatch(/bench press/i);
    expect(bench.exerciseId).toBeTruthy();
    expect(bench.sets).toEqual([{ weight: 185, reps: 8 }, { weight: 190, reps: 6 }, { weight: 195, reps: 4 }]);
    // The person's or the library's skull crusher where there is one (production: EZ-Bar Skull Crusher); else a new name.
    expect(skull.name).toMatch(/skull ?crusher/i);
    console.log("matched:", bench.asWritten, "→", bench.name, "|", skull.asWritten, "→", skull.name, skull.exerciseId ? "" : "(new)");
    expect(skull.sets.map((x) => x.reps)).toEqual([12, 12, 12]);
    expect(r.workout.missingReps).toBe(false);
    const s = await logParsedWorkout(r.workout, today);
    expect(s.ok).toBe(true);
    const row = await saved((s as { sessionId: string }).sessionId);
    expect(row.sets.map((x) => `${x.exercise?.name?.toLowerCase()} ${x.weight}x${x.reps}`)).toEqual([
      ...["185x8", "190x6", "195x4"].map((x) => `${bench.name.toLowerCase()} ${x}`),
      ...[1, 2, 3].map(() => `${skull.name.toLowerCase()} nullx12`),
    ]);
    // Listed with every other session this person has done (History, the heatmap and Progress read these).
    const all = await prisma.workoutLog.findMany({ where: { clientId, completedAt: { not: null } }, select: { id: true } });
    expect(all).toHaveLength(3);
  }, 60_000);
});
