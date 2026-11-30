/**
 * "What did you do?" with cardio: a walk and lifts are one session (the walk's kind and minutes on it, the lifts as sets),
 * a run alone is a run, and editing a session in the logger keeps its cardio. No AI call: the parsed workout is built here.
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/actions/quick-log-cardio.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { sessionMode } from "@/lib/history/mode";
import { workOf } from "@/lib/history/work";
import type { ParsedWorkout } from "@/lib/workout-prompt/types";

const current = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
vi.mock("@/lib/auth", () => ({ auth: async () => (current.user ? { user: current.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: () => undefined }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

describe.skipIf(!process.env.ATLAS_DB_TEST)("cardio from the prompt box, saved on the session", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";
  let clientId = "";
  let benchId = "";
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const today = new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    ws = (await prisma.workspace.create({ data: { name: "prompt cardio test" }, select: { id: true } })).id;
    const userId = (await prisma.user.create({ data: { email: `${tag}-pat@example.test`, name: "Pat", role: "CLIENT", workspaceId: ws }, select: { id: true } })).id;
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
    await prisma.user.deleteMany({ where: { workspaceId: ws } });
    await prisma.workspace.delete({ where: { id: ws } });
  });

  const row = (id: string) =>
    prisma.workoutLog.findUniqueOrThrow({ where: { id }, select: { source: true, title: true, durationMin: true, activity: true, distanceM: true, date: true, completedAt: true, sets: { select: { exerciseId: true, weight: true, reps: true, completed: true } } } });
  const history = (r: Awaited<ReturnType<typeof row>>) => ({ id: "s", date: r.date, completedAt: r.completedAt, durationMin: r.durationMin, activity: r.activity, sets: r.sets });

  const mixed: ParsedWorkout = {
    type: "strength", title: "Walk and bench", estMinutes: 23, durationMin: 20, rounds: null, missingReps: false,
    cardio: { activity: "WALK", label: "Walk", minutes: 20, distanceM: null },
    exercises: [{ exerciseId: null, name: "", asWritten: "bench", unit: "reps", sets: [{ weight: 185, reps: 8 }] }],
  };
  let mixedId = "";

  it("20 minute walk then bench 185x8: one session, the walk on it and the bench as a set; mixed, both counted", async () => {
    const { logParsedWorkout } = await import("@/lib/actions/prompt-log");
    // A name new to this workspace: made when saved, as a typed name is.
    const w = { ...mixed, exercises: [{ ...mixed.exercises[0], name: `Benchtest ${tag}` }] };
    const s = await logParsedWorkout(w, today);
    expect(s.ok).toBe(true);
    mixedId = (s as { sessionId: string }).sessionId;
    const r = await row(mixedId);
    benchId = r.sets[0]?.exerciseId ?? "";
    expect(benchId).toBeTruthy();
    expect(r).toMatchObject({ source: "OFF_PLAN", title: "Walk and bench", durationMin: 20, activity: "WALK", distanceM: null, sets: [{ weight: 185, reps: 8, completed: true }] });
    expect(await prisma.workoutLog.count({ where: { clientId } })).toBe(1);
    expect(await prisma.workoutLog.findUniqueOrThrow({ where: { id: mixedId }, select: { promptText: true, totalMin: true } })).toEqual({ promptText: null, totalMin: null });
    expect(sessionMode(history(r))).toBe("M");
    expect(workOf(history(r))).toMatchObject({ sets: 1, walkMin: 20, units: 3 });
  });

  it("editing it in the logger (which doesn't send cardio) keeps the walk; the sets are what was saved", async () => {
    const { saveQuickSession, loadQuickSession } = await import("@/lib/actions/quick-log");
    expect(await loadQuickSession({ sessionId: mixedId })).toMatchObject({ durationMin: 20, activity: "WALK", distanceM: null });
    const s = await saveQuickSession({ sessionId: mixedId, date: today, title: "Walk and bench", durationMin: 20, exercises: [{ exerciseId: benchId, name: `Benchtest ${tag}`, sets: [{ weight: 185, reps: 8, band: null }, { weight: 185, reps: 6, band: null }] }] });
    expect(s).toEqual({ ok: true, sessionId: mixedId });
    const r = await row(mixedId);
    expect(r).toMatchObject({ activity: "WALK", durationMin: 20 });
    expect(r.sets).toHaveLength(2);
  });

  it("45 minutes: walked 20, then lifts: the whole length and the words kept; durationMin is still the walk's", async () => {
    const { logParsedWorkout } = await import("@/lib/actions/prompt-log");
    const prompt = "45 minutes: walked 20 minutes, then bench 185x8";
    const s = await logParsedWorkout({ ...mixed, totalMin: 45, estMinutes: 45, prompt: `  ${prompt} `, exercises: [{ ...mixed.exercises[0], exerciseId: benchId, name: `Benchtest ${tag}` }] }, today);
    expect(s.ok).toBe(true);
    const id = (s as { sessionId: string }).sessionId;
    const kept = () => prisma.workoutLog.findUniqueOrThrow({ where: { id }, select: { promptText: true, totalMin: true, durationMin: true, activity: true } });
    expect(await kept()).toEqual({ promptText: prompt, totalMin: 45, durationMin: 20, activity: "WALK" });

    // The words come back only when asked for by name: not in an include (the coach's session API), not in the logger's load.
    const coachShape = await prisma.workoutLog.findFirst({ where: { id }, include: { sets: true } });
    expect(coachShape && "promptText" in coachShape).toBe(false);
    expect(coachShape?.totalMin).toBe(45);
    const { loadQuickSession } = await import("@/lib/actions/quick-log");
    const loaded = await loadQuickSession({ sessionId: id });
    expect(loaded).toMatchObject({ durationMin: 20, totalMin: 45, activity: "WALK" });
    expect(JSON.stringify(loaded)).not.toContain("walked 20");

    // The summary: the whole length, the walk on top with its minutes, then the lifts.
    const { buildSessionSummary } = await import("@/lib/sessions/summary");
    const sum = await buildSessionSummary({ id, clientId }, "You");
    expect(sum).toMatchObject({ minutes: 45, setCount: 1, lines: [{ name: "Walk", sets: "20 min" }, { sets: "185×8" }] });
    expect(JSON.stringify(sum)).not.toContain("walked 20");
    // The Plan calendar's card for a session done off the plan: the same whole length.
    const { loadOffPlanSessions } = await import("@/lib/plan/off-plan-load");
    const cards = await loadOffPlanSessions({ clientId, workspaceId: ws, timeZone: "UTC", from: "2000-01-01", to: "2100-01-01" });
    expect(cards.find((c) => c.id === id)).toMatchObject({ minutes: 45, sets: 1 });

    // An edit never changes the words; the whole length only when sent.
    const { saveQuickSession } = await import("@/lib/actions/quick-log");
    const sets = [{ exerciseId: benchId, name: `Benchtest ${tag}`, sets: [{ weight: 185, reps: 8, band: null }] }];
    expect((await saveQuickSession({ sessionId: id, date: today, title: "Walk and bench", durationMin: 20, promptText: "something else", exercises: sets })).ok).toBe(true);
    expect(await kept()).toEqual({ promptText: prompt, totalMin: 45, durationMin: 20, activity: "WALK" });
    expect((await saveQuickSession({ sessionId: id, date: today, title: "Walk and bench", durationMin: 20, totalMin: 50, exercises: sets })).ok).toBe(true);
    expect(await kept()).toEqual({ promptText: prompt, totalMin: 50, durationMin: 20, activity: "WALK" });
  });

  it("a session logged by hand (no words) keeps none, and no whole length", async () => {
    const { saveQuickSession } = await import("@/lib/actions/quick-log");
    const s = await saveQuickSession({ date: today, title: "Bench", durationMin: 30, exercises: [{ exerciseId: benchId, name: `Benchtest ${tag}`, sets: [{ weight: 185, reps: 5, band: null }] }] });
    expect(s.ok).toBe(true);
    expect(await prisma.workoutLog.findUniqueOrThrow({ where: { id: (s as { sessionId: string }).sessionId }, select: { promptText: true, totalMin: true, durationMin: true } })).toEqual({ promptText: null, totalMin: null, durationMin: 30 });
  });

  it("30 minute run, 2 miles: a run with its minutes and distance, no sets", async () => {
    const { logParsedWorkout } = await import("@/lib/actions/prompt-log");
    const run: ParsedWorkout = { type: "cardio", title: "Run", estMinutes: 30, durationMin: 30, rounds: null, missingReps: false, exercises: [], cardio: { activity: "RUN", label: "Run", minutes: 30, distanceM: 3219 } };
    const s = await logParsedWorkout(run, today);
    expect(s.ok).toBe(true);
    const r = await row((s as { sessionId: string }).sessionId);
    expect(r).toMatchObject({ title: "Run", durationMin: 30, activity: "RUN", distanceM: 3219, sets: [] });
    expect(sessionMode(history(r))).toBe("R");
    expect(workOf(history(r))).toMatchObject({ runMin: 30, units: 10 });
  });
});
