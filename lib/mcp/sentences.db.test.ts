/**
 * The AI tools say "done" only when it is: log_workout says when a workout is still open; plan edits reach every remaining
 * week (or this week only) and say how many; add_workout lands on a weekday; move_session moves a session's day; a /start
 * sign-up's plan starts on today in the browser's zone. LOCAL database only:
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/mcp/sentences.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("@/lib/auth", () => ({ auth: async () => null }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: () => undefined }) }));

const RUN = !!process.env.ATLAS_DB_TEST && /@(localhost|127\.0\.0\.1):/.test(process.env.DATABASE_URL ?? "");

type Athlete = { user: string; client: string; ws: string };
type Data = Record<string, unknown> & { summary?: string };

describe.skipIf(!RUN)("AI tools say what really happened (local database)", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let tool: (name: string, who: Athlete, args: Record<string, unknown>, role?: "CLIENT" | "TRAINER", userId?: string) => Promise<{ outcome: string; data?: Data; message?: string }>;
  const tag = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
  let A: Athlete;
  let B: Athlete;
  const spaces: string[] = [];
  const today = new Date().toISOString().slice(0, 10);
  const plusDays = (day: string, k: number) => new Date(Date.parse(`${day}T12:00:00Z`) + k * 86_400_000).toISOString().slice(0, 10);

  const athlete = async (key: string, extra: { timeZone?: string; now?: Date } = {}): Promise<Athlete> => {
    const { createAthlete, GUEST_EMAIL_DOMAIN } = await import("@/lib/guest");
    const made = await createAthlete({ name: `T ${key}`, email: `${tag}-${key}@${GUEST_EMAIL_DOMAIN}`, passwordHash: null, prefs: { goal: "strength", experience: "intermediate", daysPerWeek: 3, equipment: "gym", minutes: 60 }, ...extra });
    spaces.push(made.workspaceId);
    const cp = await prisma.clientProfile.findFirstOrThrow({ where: { userId: made.id }, select: { id: true } });
    return { user: made.id, client: cp.id, ws: made.workspaceId };
  };

  /** Plan workouts in date order, with their exercises. */
  const planOf = (a: Athlete) =>
    prisma.assignedWorkout.findMany({
      where: { programAssignment: { clientId: a.client, status: "ACTIVE" } },
      orderBy: [{ scheduledDate: "asc" }, { order: "asc" }],
      select: { id: true, name: true, order: true, scheduledDate: true, exercises: { orderBy: { order: "asc" }, select: { id: true, exerciseId: true, prescribedSets: true, exercise: { select: { slug: true } } } } },
    });

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    const { executeTool } = await import("./tool");
    const { TOOLS } = await import("./server");
    const { lookupClient, lookupOwnClient } = await import("./data");
    const deps = { transport: "http" as const, audit: async () => {}, lookupClient, lookupOwn: lookupOwnClient, allowWrite: async () => true };
    tool = async (name, who, args, role = "CLIENT", userId) => {
      const def = TOOLS.find((t) => t.name === name)!;
      const caller = { userId: userId ?? who.user, role, workspaceId: who.ws, clientProfileId: role === "CLIENT" ? who.client : null };
      return (await executeTool(def, caller, args, deps)) as { outcome: string; data?: Data; message?: string };
    };
    A = await athlete("a", { timeZone: "UTC" });
    B = await athlete("b", { timeZone: "UTC" });
  }, 120_000);

  afterAll(async () => {
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    for (const ws of spaces) await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
  }, 60_000);

  it("log_workout says plainly when the workout is still open, and LOGGED once finished", async () => {
    const w = (await planOf(A))[0];
    const sets = [{ exerciseId: w.exercises[0].exerciseId, setNumber: 1, weight: 185, reps: 8 }];
    const open = await tool("log_workout", A, { assignedWorkoutId: w.id, sets });
    expect(open.outcome).toBe("ok");
    expect(open.data).toMatchObject({ status: "open — not in History until finished", finished: false, note: expect.stringContaining("complete: true") });
    const done = await tool("log_workout", A, { assignedWorkoutId: w.id, sets: [{ ...sets[0], setNumber: 2, weight: 190, reps: 6 }], complete: true });
    expect(done.data).toMatchObject({ status: "LOGGED", finished: true });
    expect(done.data).not.toHaveProperty("note");
    // Sending more sets to a finished workout: still finished.
    const again = await tool("log_workout", A, { assignedWorkoutId: w.id, sets });
    expect(again.data).toMatchObject({ status: "LOGGED", finished: true });
  });

  it("swap reaches every remaining week by default, this week only on request; earlier and logged workouts are untouched", async () => {
    const { CATALOG_BY_SLUG } = await import("@/lib/plan/catalog");
    const plan = await planOf(A);
    // A workout that repeats: its week-2 instance is the one edited; week 1 (earlier) and week 3 (logged) must not change.
    const name = plan[1].name;
    const same = plan.filter((w) => w.name === name);
    expect(same.length).toBeGreaterThan(4);
    const [w1, w2, w3, ...rest] = same;
    const lift = w2.exercises[0];
    const logged = w3.exercises.find((e) => e.exerciseId === lift.exerciseId)!;
    expect((await tool("log_workout", A, { assignedWorkoutId: w3.id, sets: [{ exerciseId: lift.exerciseId, setNumber: 1, weight: 100, reps: 5 }], complete: true })).outcome).toBe("ok");
    const used = new Set(plan.flatMap((w) => w.exercises.map((e) => e.exercise.slug)));
    const slug = Object.keys(CATALOG_BY_SLUG).find((s) => !used.has(s) && (CATALOG_BY_SLUG[s].unit ?? "reps") === "reps")!;

    const r = await tool("edit_plan", A, { action: "swap_exercise", planExerciseId: lift.id, slug });
    expect(r.outcome, JSON.stringify(r)).toBe("ok");
    const expected = [w2, ...rest].filter((w) => w.exercises.some((e) => e.exerciseId === lift.exerciseId));
    expect(r.data).toMatchObject({ scope: "remaining", swapped: true, workoutsChanged: expected.length, weeksChanged: expected.length });
    expect(r.data!.summary).toMatch(/every remaining week/);

    const after = await planOf(A);
    const ex = (id: string, aweId: string) => after.find((w) => w.id === id)!.exercises.find((e) => e.id === aweId)!;
    const newId = ex(w2.id, lift.id).exerciseId;
    expect(newId).not.toBe(lift.exerciseId);
    for (const w of expected) expect(after.find((x) => x.id === w.id)!.exercises.some((e) => e.exerciseId === newId)).toBe(true);
    expect(after.find((x) => x.id === w1.id)!.exercises.some((e) => e.exerciseId === lift.exerciseId)).toBe(true);
    expect(ex(w3.id, logged.id).exerciseId).toBe(lift.exerciseId);

    // This week only: one workout.
    const back = await tool("edit_plan", A, { action: "swap_exercise", planExerciseId: lift.id, exerciseId: lift.exerciseId, scope: "this_week" });
    expect(back.data).toMatchObject({ scope: "this_week", workoutsChanged: 1, weeksChanged: 1 });
    const again = await planOf(A);
    expect(again.find((w) => w.id === w2.id)!.exercises.find((e) => e.id === lift.id)!.exerciseId).toBe(lift.exerciseId);
    expect(again.find((w) => w.id === rest[0].id)!.exercises.some((e) => e.exerciseId === newId)).toBe(true);

    // set_targets and remove_exercise reach the same way.
    const t = await tool("edit_plan", A, { action: "set_targets", planExerciseId: ex(rest[0].id, rest[0].exercises[0].id).id, sets: 5 });
    expect(t.data).toMatchObject({ scope: "remaining", workoutsChanged: rest.filter((w) => w.exercises.some((e) => e.exerciseId === rest[0].exercises[0].exerciseId)).length });
  });

  it("add_workout on a weekday lands on that weekday in each remaining week, and the result names the dates", async () => {
    const r = await tool("edit_plan", A, { action: "add_workout", name: "Core", weekday: "friday", timezone: "UTC" });
    expect(r.outcome, JSON.stringify(r)).toBe("ok");
    const added = r.data!.added as Array<{ assignedWorkoutId: string; date: string; week: number }>;
    expect(added.length).toBeGreaterThan(5);
    for (const a of added) {
      expect(new Date(`${a.date}T12:00:00Z`).getUTCDay()).toBe(5);
      expect(a.date >= today).toBe(true);
    }
    // One per week, a week apart.
    for (let i = 1; i < added.length; i++) expect(added[i].date).toBe(plusDays(added[i - 1].date, 7));
    const label = new Date(`${added[0].date}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
    expect(r.data!.summary).toContain(`Added Core on Fridays: ${label}`);
    const rows = await prisma.assignedWorkout.findMany({ where: { id: { in: added.map((a) => a.assignedWorkoutId) } }, select: { name: true, scheduledDate: true } });
    expect(rows.every((w) => w.name === "Core" && w.scheduledDate.toISOString().slice(0, 10) === added.find((a) => a.date === w.scheduledDate.toISOString().slice(0, 10))?.date)).toBe(true);

    const one = await tool("edit_plan", A, { action: "add_workout", name: "Mobility", weekday: "sunday", week: 3, scope: "this_week" });
    expect(one.data).toMatchObject({ workoutsAdded: 1 });
    expect(new Date(`${(one.data!.added as Array<{ date: string }>)[0].date}T12:00:00Z`).getUTCDay()).toBe(0);
  });

  it("move_session moves an own session's day (in the person's zone), keeps its sets and notes, refuses the future and other clients", async () => {
    const w = (await planOf(B))[0];
    const yesterday = plusDays(today, -1);
    const logged = await tool("log_workout", B, { assignedWorkoutId: w.id, date: yesterday, complete: true, timezone: "America/New_York", sets: [{ exerciseId: w.exercises[0].exerciseId, setNumber: 1, weight: 135, reps: 5 }] });
    const id = logged.data!.workoutLogId as string;
    await prisma.sessionNote.create({ data: { clientId: B.client, workoutLogId: id, date: new Date(), rawInput: "Felt good", structuredNote: {}, authorRole: "ATHLETE" } });
    const nyToday = new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(new Date());

    const r = await tool("move_session", B, { workoutLogId: id, timezone: "America/New_York" });
    expect(r.outcome, JSON.stringify(r)).toBe("ok");
    expect(r.data).toMatchObject({ session: w.name, from: yesterday, to: nyToday, actedOn: { who: "you" } });
    const row = await prisma.workoutLog.findUniqueOrThrow({ where: { id }, select: { date: true, assignedWorkoutId: true, _count: { select: { sets: true, notes: true } } } });
    expect(new Intl.DateTimeFormat("en-CA", { timeZone: "America/New_York" }).format(row.date)).toBe(nyToday);
    expect(row).toMatchObject({ assignedWorkoutId: w.id, _count: { sets: 1, notes: 1 } });

    expect(await tool("move_session", B, { workoutLogId: id, to: plusDays(nyToday, 1), timezone: "America/New_York" })).toMatchObject({ outcome: "validation_error", message: "That day hasn't happened yet." });
    expect(await tool("move_session", A, { workoutLogId: id, to: yesterday })).toMatchObject({ outcome: "not_found" });
    expect(await tool("move_session", A, { workoutLogId: id, to: yesterday, clientId: B.client })).toMatchObject({ outcome: "not_found" });

    // A coach in B's workspace may move B's session, as the coach's logger lets them.
    const coach = await prisma.user.create({ data: { email: `${tag}-coach@guest.atlas.app`, role: "TRAINER", workspaceId: B.ws }, select: { id: true } });
    const c = await tool("move_session", B, { workoutLogId: id, to: yesterday, clientId: B.client, timezone: "America/New_York" }, "TRAINER", coach.id);
    expect(c.data).toMatchObject({ from: nyToday, to: yesterday, actedOn: { who: "client" } });
  });

  it("a /start sign-up after 7 pm in New York starts the plan today there and saves the zone", async () => {
    // Nov 27, 19:30 in New York is already Nov 28 in UTC.
    const late = await athlete("ny", { timeZone: "America/New_York", now: new Date("2026-11-28T00:30:00Z") });
    const user = await prisma.user.findUniqueOrThrow({ where: { id: late.user }, select: { timeZone: true } });
    expect(user.timeZone).toBe("America/New_York");
    const plan = await prisma.programAssignment.findFirstOrThrow({ where: { clientId: late.client, status: "ACTIVE" }, select: { startDate: true } });
    expect(plan.startDate.getTime()).toBe(new Date("2026-11-27T00:00:00").getTime());
    const first = await prisma.assignedWorkout.findFirstOrThrow({ where: { programAssignment: { clientId: late.client } }, orderBy: { scheduledDate: "asc" }, select: { scheduledDate: true } });
    expect(first.scheduledDate.toISOString().slice(0, 10) >= "2026-11-27").toBe(true);

    // A zone that isn't one is ignored: nothing saved.
    const junk = await athlete("junk", { timeZone: "Mars/Olympus" });
    expect((await prisma.user.findUniqueOrThrow({ where: { id: junk.user }, select: { timeZone: true } })).timeZone).toBeNull();
  });
});
