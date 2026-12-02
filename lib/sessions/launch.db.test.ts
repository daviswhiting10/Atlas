/**
 * Opening the app goes back into a session started today; the stored start is the clock; the server checks the length.
 * On the local Postgres (docs/local-postgres.md):
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/sessions/launch.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ user: null as null | Record<string, unknown>, tz: "America/New_York" }));
vi.mock("@/lib/auth", () => ({ auth: async () => (current.user ? { user: current.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: (k: string) => (k === "tz" ? { value: current.tz } : undefined) }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const NY = "America/New_York";
const MIN = 60_000;

describe.skipIf(!process.env.ATLAS_DB_TEST)("opening the app, the stored start and the finish length", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  // Two athletes in one workspace (a client and the coach's own training), and another client.
  const ids = { clientUser: "", client: "", coachUser: "", coachProfile: "", otherUser: "", other: "" };
  const workouts: Record<string, Array<{ id: string; aweId: string }>> = {};
  const asUser = (who: "client" | "coach" | "other") =>
    who === "client"
      ? { id: ids.clientUser, role: "CLIENT", email: `${tag}-a@test.invalid`, workspaceId: ws, clientProfileId: ids.client }
      : who === "coach"
        ? { id: ids.coachUser, role: "TRAINER", email: `${tag}-c@test.invalid`, workspaceId: ws }
        : { id: ids.otherUser, role: "CLIENT", email: `${tag}-o@test.invalid`, workspaceId: ws, clientProfileId: ids.other };

  async function plan(clientId: string, key: string) {
    const { saveSheetPlan } = await import("@/lib/programs/save-sheet-plan");
    const days = ["Day 1", "Day 2", "Day 3"].map((name, i) => ({ name, exercises: [{ name: ["Bench Press", "Back Squat", "Deadlift"][i], weeks: [{ week: 1, setsReps: "3x5", load: "" }] }] }));
    await saveSheetPlan({ workspaceId: ws, clientId, grid: { days }, name: `Plan ${key}`, goals: [], history: false, status: "ACTIVE", weekOneStart: new Date() } as never);
    const rows = await prisma.assignedWorkout.findMany({
      where: { programAssignment: { clientId } },
      orderBy: [{ scheduledDate: "asc" }, { order: "asc" }],
      select: { id: true, exercises: { select: { id: true }, take: 1 } },
    });
    workouts[key] = rows.map((r) => ({ id: r.id, aweId: r.exercises[0].id }));
  }

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    ws = (await prisma.workspace.create({ data: { name: "launch test" }, select: { id: true } })).id;
    const mk = async (email: string, role: "CLIENT" | "TRAINER") => (await prisma.user.create({ data: { email, name: "Sam", role, workspaceId: ws }, select: { id: true } })).id;
    ids.clientUser = await mk(`${tag}-a@test.invalid`, "CLIENT");
    ids.coachUser = await mk(`${tag}-c@test.invalid`, "TRAINER");
    ids.otherUser = await mk(`${tag}-o@test.invalid`, "CLIENT");
    const profile = async (userId: string) => (await prisma.clientProfile.create({ data: { workspaceId: ws, userId, fullName: "Sam", status: "ACTIVE", goalTargets: { athlete: { demo: false } } }, select: { id: true } })).id;
    ids.client = await profile(ids.clientUser);
    ids.coachProfile = await profile(ids.coachUser);
    ids.other = await profile(ids.otherUser);
    await plan(ids.client, "client");
    await plan(ids.coachProfile, "coach");
    await plan(ids.other, "other");
  }, 120_000);

  afterAll(async () => {
    if (!ws) return;
    // The cleanup removes only workspaces whose logins are all made-up: give this test's logins made-up addresses first.
    for (const u of await prisma.user.findMany({ where: { workspaceId: ws }, select: { id: true } })) await prisma.user.update({ where: { id: u.id }, data: { email: `${u.id}@guest.atlas.app` } });
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
  }, 60_000);

  const tick = async (who: "client" | "coach" | "other", w: { id: string; aweId: string }, setNumber = 1) => {
    current.user = asUser(who);
    const { saveSet } = await import("@/lib/actions/athlete");
    return saveSet({ assignedWorkoutId: w.id, aweId: w.aweId, setNumber, weight: 135, reps: 5, done: true });
  };

  it("nothing started: opening the app goes home (Today for a client, the dashboard for a coach)", async () => {
    const { launchPath } = await import("./launch");
    expect(await launchPath(asUser("client"), NY)).toBe("/today");
    expect(await launchPath(asUser("coach"), NY)).toBe("/dashboard");
  });

  it("the first saved set is the stored start; every save returns it, the same each time", async () => {
    const w = workouts.client[1]; // Day 2: out of plan order
    const before = Date.now();
    const first = await tick("client", w, 1);
    const second = await tick("client", w, 2);
    expect(Date.parse(first.startedAt)).toBeGreaterThanOrEqual(before - 1000);
    expect(second.startedAt).toBe(first.startedAt);
    const row = await prisma.workoutLog.findUniqueOrThrow({ where: { assignedWorkoutId: w.id }, select: { createdAt: true } });
    expect(row.createdAt.toISOString()).toBe(first.startedAt);
    const { getLoggerData } = await import("@/lib/athlete/data");
    expect((await getLoggerData(w.id))?.startedAt).toBe(first.startedAt);
    // Not started: no start.
    expect((await getLoggerData(workouts.client[2].id))?.startedAt).toBeNull();
  }, 60_000);

  it("a client's own session started today: opening the app goes into its logger; Today and + Log agree", async () => {
    const { launchPath } = await import("./launch");
    const w = workouts.client[1];
    expect(await launchPath(asUser("client"), NY)).toBe(`/workouts/${w.id}`);
    current.user = asUser("client");
    const { logOptions } = await import("@/lib/actions/athlete");
    expect((await logOptions()).inProgress?.id).toBe(w.id);
    const { loadPlanOverview } = await import("@/lib/plan/overview");
    const { planSchedule } = await import("@/lib/plan/schedule");
    const { localDay } = await import("@/lib/athlete/sessions");
    const p = (await loadPlanOverview({ clientId: ids.client, workspaceId: ws }))!;
    const s = planSchedule(p.workouts, localDay(new Date(), NY), NY);
    expect(s.inProgress?.id).toBe(w.id);
    expect(s.inProgress?.setsDone).toBe(2);
    expect(s.next?.id).toBe(workouts.client[0].id); // up next is still Day 1
  }, 60_000);

  it("someone else's session is never theirs: the other client's start doesn't move this one, and the reverse", async () => {
    const { launchPath } = await import("./launch");
    await tick("other", workouts.other[0]);
    expect(await launchPath(asUser("coach"), NY)).toBe("/dashboard");
    expect(await launchPath(asUser("other"), NY)).toBe(`/workouts/${workouts.other[0].id}`);
    expect(await launchPath(asUser("client"), NY)).toBe(`/workouts/${workouts.client[1].id}`);
    // The same ids with another workspace (a forged session) find nothing.
    expect(await launchPath({ ...asUser("client"), workspaceId: "nope" }, NY)).toBe("/today");
  }, 60_000);

  it("a coach with their own training profile goes into their session too", async () => {
    const { launchPath } = await import("./launch");
    await tick("coach", workouts.coach[0]);
    expect(await launchPath(asUser("coach"), NY)).toBe(`/workouts/${workouts.coach[0].id}`);
  }, 60_000);

  it("a guest goes home, and a coach with no training profile goes home without one being made", async () => {
    const { launchPath } = await import("./launch");
    expect(await launchPath({ ...asUser("client"), email: `${tag}@guest.atlas.app` }, NY)).toBe("/today");
    const bare = (await prisma.user.create({ data: { email: `${tag}-bare@test.invalid`, name: "B", role: "TRAINER", workspaceId: ws }, select: { id: true } })).id;
    expect(await launchPath({ id: bare, role: "TRAINER", email: `${tag}-bare@test.invalid`, workspaceId: ws }, NY)).toBe("/dashboard");
    expect(await prisma.clientProfile.count({ where: { userId: bare } })).toBe(0);
  }, 60_000);

  it("a session started yesterday (in their timezone) is not in progress: opening the app goes home, but + Log still offers to continue it", async () => {
    const { launchPath } = await import("./launch");
    const w = workouts.client[1];
    // Move the stored start back a day (test rows only).
    const log = await prisma.workoutLog.findUniqueOrThrow({ where: { assignedWorkoutId: w.id }, select: { id: true, createdAt: true } });
    await prisma.workoutLog.update({ where: { id: log.id }, data: { createdAt: new Date(log.createdAt.getTime() - 24 * 60 * MIN) } });
    expect(await launchPath(asUser("client"), NY)).toBe("/today");
    current.user = asUser("client");
    const { logOptions } = await import("@/lib/actions/athlete");
    // The older draft is still offered, as it always was (nothing was started today).
    expect((await logOptions()).inProgress?.id).toBe(w.id);

    // Another workout started today: it wins in + Log, and opening the app goes into it (never into the older one).
    const t = workouts.client[2];
    await tick("client", t);
    current.user = asUser("client");
    expect((await logOptions()).inProgress?.id).toBe(t.id);
    expect(await launchPath(asUser("client"), NY)).toBe(`/workouts/${t.id}`);
    // Back as it was: today's test session removed (test rows only), the older one's start restored.
    const tl = await prisma.workoutLog.findUniqueOrThrow({ where: { assignedWorkoutId: t.id }, select: { id: true } });
    await prisma.setLog.deleteMany({ where: { workoutLogId: tl.id } });
    await prisma.workoutLog.delete({ where: { id: tl.id } });
    await prisma.workoutLog.update({ where: { id: log.id }, data: { createdAt: log.createdAt } });
  }, 60_000);

  it("finish: the phone's minutes are kept, but never more than the time since the stored start", async () => {
    const w = workouts.client[1];
    const log = await prisma.workoutLog.findUniqueOrThrow({ where: { assignedWorkoutId: w.id }, select: { id: true } });
    // Started 32 minutes ago.
    await prisma.workoutLog.update({ where: { id: log.id }, data: { createdAt: new Date(Date.now() - 32 * MIN) } });
    current.user = asUser("client");
    const { finishWorkout } = await import("@/lib/actions/athlete");
    await finishWorkout({ assignedWorkoutId: w.id, durationMin: 500 }); // a phone clock hours fast
    expect((await prisma.workoutLog.findUniqueOrThrow({ where: { id: log.id }, select: { durationMin: true } })).durationMin).toBe(32);
    // Finished: nothing in progress, and opening the app goes home.
    const { launchPath } = await import("./launch");
    expect(await launchPath(asUser("client"), NY)).toBe("/today");
  }, 60_000);

  it("finish with no minutes from the phone (its first save hadn't answered): the server counts from the stored start", async () => {
    const w = workouts.coach[0];
    const log = await prisma.workoutLog.findUniqueOrThrow({ where: { assignedWorkoutId: w.id }, select: { id: true } });
    await prisma.workoutLog.update({ where: { id: log.id }, data: { createdAt: new Date(Date.now() - 47 * MIN) } });
    current.user = asUser("coach");
    const { finishWorkout } = await import("@/lib/actions/athlete");
    await finishWorkout({ assignedWorkoutId: w.id });
    expect((await prisma.workoutLog.findUniqueOrThrow({ where: { id: log.id }, select: { durationMin: true } })).durationMin).toBe(47);
    // A finished session saved again keeps its length.
    await finishWorkout({ assignedWorkoutId: w.id });
    expect((await prisma.workoutLog.findUniqueOrThrow({ where: { id: log.id }, select: { durationMin: true } })).durationMin).toBe(47);
  }, 60_000);
});
