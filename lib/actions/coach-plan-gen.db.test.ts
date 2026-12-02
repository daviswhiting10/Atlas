/**
 * Coach plan generation ("Describe it", intake's "Write one for me"): the AI's plan is a draft (PAUSED, its program out of
 * My programs) that the client can't see on Plan, Today or MCP until the coach assigns it. The AI call is the coach's
 * (their user id on the usage row, their workspace's cap). The model itself is replaced: the Anthropic SDK is mocked, so
 * the real callAI runs (the cap check, the usage row) with a canned reply.
 *
 * Runs against the local database only:
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/actions/coach-plan-gen.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

const current = vi.hoisted(() => ({ user: null as null | Record<string, unknown> }));
const ai = vi.hoisted(() => ({ replies: [] as string[], calls: [] as Array<{ system: string; user: string }>, fallback: "" }));
vi.mock("@/lib/auth", () => ({ auth: async () => (current.user ? { user: current.user } : null) }));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, revalidateTag: () => {} }));
vi.mock("next/headers", () => ({ headers: () => new Headers(), cookies: () => ({ get: () => undefined }) }));
vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));
vi.mock("@anthropic-ai/sdk", () => ({
  default: class {
    messages = {
      create: async (req: { system: string; messages: Array<{ content: string }> }) => {
        ai.calls.push({ system: req.system, user: req.messages[0].content });
        const text = ai.replies.length > 0 ? ai.replies.shift()! : ai.fallback;
        return { content: [{ type: "text", text }], usage: { input_tokens: 100, output_tokens: 200 } };
      },
    };
  },
}));

const RUN = !!process.env.ATLAS_DB_TEST;

const outline = (name: string, extra: Array<{ exercise: string; prescription: string }> = []) =>
  JSON.stringify({
    name,
    weeks: 4,
    note: "No deep knee bends or jumps for the knee: hinges and bridges instead.",
    days: [
      { name: "Lower", exercises: [{ exercise: "Romanian Deadlift", prescription: "3x8-10" }, { exercise: "Hip Thrust", prescription: "3x10" }, ...extra] },
      { name: "Upper", exercises: [{ exercise: "Lat Pulldown", prescription: "3x10" }, { exercise: "Seated Cable Row", prescription: "3x10" }] },
    ],
  });

describe.skipIf(!RUN)("coach plan generation", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";
  let coachId = "";
  const tag = Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const day = new Date().toISOString().slice(0, 10);

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    delete process.env.ATLAS_AI_DAILY_CAP;
    ({ prisma } = await import("@/lib/db/client"));
    ws = (await prisma.workspace.create({ data: { name: "coach-plan-gen test" }, select: { id: true } })).id;
    coachId = (await prisma.user.create({ data: { email: `${tag}-coach@test.invalid`, name: "Coach", role: "TRAINER", workspaceId: ws, emailVerified: new Date() }, select: { id: true } })).id;
    current.user = { id: coachId, email: `${tag}-coach@test.invalid`, role: "TRAINER", workspaceId: ws, name: "Coach" };
    ai.fallback = outline("Knee-friendly fat loss");
  }, 60_000);

  afterAll(async () => {
    // The cleanup only removes all-guest workspaces: the coach becomes one first.
    if (!ws) return;
    await prisma.user.update({ where: { id: coachId }, data: { email: `${tag}-coach@guest.atlas.app` } });
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
  }, 60_000);

  async function client(fullName: string, extra: Record<string, unknown> = {}) {
    return (await prisma.clientProfile.create({ data: { workspaceId: ws, fullName, status: "ACTIVE", ...extra }, select: { id: true } })).id;
  }
  /** A live plan from the library, as a coach assigned it before. */
  async function withLivePlan(clientId: string) {
    const { assignProgram } = await import("@/lib/db/programs");
    const program = await libraryProgram("Old plan");
    return (await assignProgram(ws, program, clientId, new Date(), undefined, "ACTIVE")).id;
  }
  async function libraryProgram(name: string) {
    const { upsertProgram } = await import("@/lib/db/programs");
    const ex = await prisma.exercise.findFirstOrThrow({ where: { name: "Back Squat", workspaceId: null }, select: { id: true } });
    const set = { setNumber: 1, repMin: 5, repMax: 5, unit: "reps" as const };
    return (await upsertProgram(ws, { name, blocks: [{ name: "Week 1", order: 1, weeks: 1, workouts: [{ name: "A", dayOfWeek: 1, order: 1, exercises: [{ exerciseId: ex.id, order: 1, prescribedSets: [set] }] }] }] })).id;
  }
  const usage = async (n: number) => {
    // callAI writes its usage row without waiting for it.
    for (let i = 0; i < 50; i++) {
      const rows = await prisma.usageLog.findMany({ where: { workspaceId: ws }, select: { userId: true, feature: true } });
      if (rows.length >= n) return rows;
      await new Promise((r) => setTimeout(r, 50));
    }
    return prisma.usageLog.findMany({ where: { workspaceId: ws }, select: { userId: true, feature: true } });
  };

  it("writes a draft the client can't see, sends what's known about them (no name, email or phone), on the coach's AI account", async () => {
    const { writeDraftPlan, assignDraftPlan } = await import("./coach-plan");
    const { loadPlanOverview } = await import("@/lib/plan/overview");
    const { loadActiveAssignment } = await import("@/lib/mcp/data");
    const { libraryForPicker } = await import("@/lib/programs/library");
    const id = await client("Jordan Avery", { email: `${tag}-jordan@test.invalid`, phone: "+1 555 201 3344", primaryGoal: "weight_loss" });
    await prisma.intakeForm.create({ data: { clientId: id, sourceType: "intake-note", parsedData: { tag: "Weight Loss", notes: "Jordan hurt her left knee skiing. Reach her on 555-201-3344." } } });
    const live = await withLivePlan(id);
    const scoped = { id, workspaceId: ws, fullName: "Jordan Avery", primaryGoal: null, keyLiftIds: [], selfServe: false };
    const before = { overview: (await loadPlanOverview({ clientId: id, workspaceId: ws }))?.id, mcp: (await loadActiveAssignment(scoped))?.id };
    expect(before).toEqual({ overview: live, mcp: live });

    ai.calls.length = 0;
    const r = await writeDraftPlan({ clientId: id, prompt: "4 days a week, fat loss, bad left knee" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.name).toBe("Knee-friendly fat loss");

    const draft = await prisma.programAssignment.findUniqueOrThrow({ where: { id: r.assignmentId }, select: { status: true, goalText: true, lighterWeeks: true, sourceProgram: { select: { isTemplate: true } }, _count: { select: { assignedWorkouts: true } } } });
    expect(draft).toEqual({ status: "PAUSED", goalText: "4 days a week, fat loss, bad left knee", lighterWeeks: false, sourceProgram: { isTemplate: false }, _count: { assignedWorkouts: 8 } });
    // Not in My programs.
    expect((await libraryForPicker(ws)).map((p) => p.name)).not.toContain("Knee-friendly fat loss");
    // The client's live plan is unchanged: Plan/Today and MCP still read it.
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: live }, select: { status: true } })).toEqual({ status: "ACTIVE" });
    expect((await loadPlanOverview({ clientId: id, workspaceId: ws }))?.id).toBe(live);
    expect((await loadActiveAssignment(scoped))?.id).toBe(live);

    // What was sent.
    expect(ai.calls).toHaveLength(1);
    const sent = ai.calls[0];
    expect(sent.system).toContain("prefer those names");
    expect(sent.user).toContain('What their coach typed: "4 days a week, fat loss, bad left knee"');
    expect(sent.user).toContain("Days per week setting: 4");
    expect(sent.user).toContain("Equipment: a full gym");
    expect(sent.user).toContain("Goal: Weight loss");
    expect(sent.user).toContain('Coach\'s intake note: "the client hurt her left knee skiing. Reach her on [phone]."');
    expect(sent.user).not.toMatch(/jordan|avery|555|test\.invalid/i);

    // The usage row is the coach's.
    expect(await usage(1)).toEqual([{ userId: coachId, feature: "coach-plan" }]);

    // Assign: now the client sees it, and the old plan is finished.
    expect(await assignDraftPlan({ clientId: id, assignmentId: r.assignmentId, startDate: day })).toEqual({ ok: true });
    expect((await loadPlanOverview({ clientId: id, workspaceId: ws }))?.id).toBe(r.assignmentId);
    expect((await loadActiveAssignment(scoped))?.id).toBe(r.assignmentId);
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: live }, select: { status: true } })).toEqual({ status: "COMPLETED" });
  }, 120_000);

  it("a client with no plan sees nothing before Assign", async () => {
    const { writeDraftPlan } = await import("./coach-plan");
    const { loadPlanOverview } = await import("@/lib/plan/overview");
    const id = await client("Sam Reed");
    const r = await writeDraftPlan({ clientId: id, prompt: "general fitness" });
    expect(r.ok).toBe(true);
    expect(await loadPlanOverview({ clientId: id, workspaceId: ws })).toBeNull();
    expect(await prisma.programAssignment.count({ where: { clientId: id, status: "ACTIVE" } })).toBe(0);
  }, 120_000);

  it("uses the lifts the client already logs: listed in the request, and matched to their history", async () => {
    const { writeDraftPlan } = await import("./coach-plan");
    const id = await client("History Client");
    const bench = await prisma.exercise.findFirstOrThrow({ where: { name: "Dumbbell Bench Press", workspaceId: null }, select: { id: true, name: true } });
    for (let i = 0; i < 3; i++) {
      const log = await prisma.workoutLog.create({ data: { clientId: id, source: "PLAN", date: new Date(Date.now() - (i + 1) * 3 * 86_400_000), completedAt: new Date() }, select: { id: true } });
      await prisma.setLog.createMany({ data: [1, 2].map((n) => ({ workoutLogId: log.id, exerciseId: bench.id, setNumber: n, weight: 50 + i, reps: 8 })) });
    }
    ai.calls.length = 0;
    ai.replies.push(outline("Upper focus", [{ exercise: "DB Bench Press", prescription: "3x8" }]));
    const r = await writeDraftPlan({ clientId: id, prompt: "3 days, build muscle" });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(ai.calls[0].user).toContain("- Dumbbell Bench Press: 3 sessions, last 50 lb x 8");
    const used = await prisma.assignedWorkoutExercise.findMany({ where: { assignedWorkout: { programAssignmentId: r.assignmentId } }, select: { exerciseId: true } });
    expect(used.some((u) => u.exerciseId === bench.id)).toBe(true);
  }, 120_000);

  it("a reply that can't be used: a plain error, nothing written", async () => {
    const { writeDraftPlan } = await import("./coach-plan");
    const id = await client("Unlucky Client");
    ai.replies.push("sorry", "still no");
    const r = await writeDraftPlan({ clientId: id, prompt: "4 days a week" });
    expect(r).toEqual({ ok: false, error: "Couldn't write a plan from that. Try again, or say it another way." });
    expect(await prisma.programAssignment.count({ where: { clientId: id } })).toBe(0);
  }, 120_000);

  it("Regenerate replaces the draft; a failed Regenerate keeps the old one", async () => {
    const { writeDraftPlan, regenerateDraftPlan } = await import("./coach-plan");
    const id = await client("Regen Client");
    const first = await writeDraftPlan({ clientId: id, prompt: "fat loss, 3 days" });
    if (!first.ok) throw new Error(first.error);
    const firstProgram = (await prisma.programAssignment.findUniqueOrThrow({ where: { id: first.assignmentId }, select: { sourceProgramId: true } })).sourceProgramId;

    ai.replies.push(outline("Second go"));
    const second = await regenerateDraftPlan({ clientId: id, assignmentId: first.assignmentId });
    if (!second.ok) throw new Error(second.error);
    expect(second.name).toBe("Second go");
    expect(await prisma.programAssignment.findMany({ where: { clientId: id }, select: { id: true, status: true, goalText: true } })).toEqual([{ id: second.assignmentId, status: "PAUSED", goalText: "fat loss, 3 days" }]);
    expect(await prisma.program.count({ where: { id: firstProgram } })).toBe(0);

    ai.replies.push("not json", "nor this");
    const failed = await regenerateDraftPlan({ clientId: id, assignmentId: second.assignmentId, prompt: "something else" });
    expect(failed.ok).toBe(false);
    expect(await prisma.programAssignment.findMany({ where: { clientId: id }, select: { id: true, status: true } })).toEqual([{ id: second.assignmentId, status: "PAUSED" }]);
  }, 120_000);

  it("Discard deletes the draft's own program", async () => {
    const { writeDraftPlan, discardDraftPlan } = await import("./coach-plan");
    const id = await client("Discard Client");
    const r = await writeDraftPlan({ clientId: id, prompt: "general fitness" });
    if (!r.ok) throw new Error(r.error);
    const programId = (await prisma.programAssignment.findUniqueOrThrow({ where: { id: r.assignmentId }, select: { sourceProgramId: true } })).sourceProgramId;
    expect(await discardDraftPlan({ clientId: id, assignmentId: r.assignmentId })).toEqual({ ok: true });
    expect(await prisma.program.count({ where: { id: programId } })).toBe(0);
    expect(await prisma.programAssignment.count({ where: { clientId: id } })).toBe(0);
  }, 120_000);

  it("Save to My programs keeps the coach's edits and lands in the library; the draft stays a draft", async () => {
    const { writeDraftPlan, saveDraftToLibrary, coachSetTargets, coachSetPlanNote, assignDraftPlan } = await import("./coach-plan");
    const { libraryForPicker } = await import("@/lib/programs/library");
    const { assignProgram, getProgram } = await import("@/lib/db/programs");
    const id = await client("Library Client", { primaryGoal: "hypertrophy" });
    const r = await writeDraftPlan({ clientId: id, prompt: "muscle, 2 days" });
    if (!r.ok) throw new Error(r.error);
    // The coach edits week 1's first exercise: 5 sets of 6.
    const awe = await prisma.assignedWorkoutExercise.findFirstOrThrow({
      where: { assignedWorkout: { programAssignmentId: r.assignmentId } },
      orderBy: [{ assignedWorkout: { scheduledDate: "asc" } }, { order: "asc" }],
      select: { id: true, assignedWorkoutId: true, exerciseId: true },
    });
    expect((await coachSetTargets(id, r.assignmentId, { aweId: awe.id, workoutId: awe.assignedWorkoutId, sets: 5, repMin: 6, repMax: 6 })).ok).toBe(true);
    await coachSetPlanNote(id, r.assignmentId, "Keep the knee happy.");

    const saved = await saveDraftToLibrary({ clientId: id, assignmentId: r.assignmentId });
    if (!saved.ok) throw new Error(saved.error);
    expect((await libraryForPicker(ws)).find((p) => p.id === saved.programId)).toMatchObject({ name: "Knee-friendly fat loss", weeks: 4, category: "Muscle gain" });
    const program = await getProgram(saved.programId, ws);
    expect(program?.isTemplate).toBe(true);
    expect(program?.description).toBe("Keep the knee happy.");
    expect(program?.blocks).toHaveLength(4);
    const first = program!.blocks[0].workouts[0].exercises[0];
    expect(first.exerciseId).toBe(awe.exerciseId);
    expect((first.prescribedSets as Array<{ repMin: number }>).map((s) => s.repMin)).toEqual([6, 6, 6, 6, 6]);
    // Week 2 kept the AI's prescription.
    expect((program!.blocks[1].workouts[0].exercises[0].prescribedSets as unknown[]).length).toBe(3);
    // The draft is untouched and still a draft.
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: r.assignmentId }, select: { status: true } })).toEqual({ status: "PAUSED" });

    // Assigned again to someone else, it lands on the same days.
    const other = await client("Second Library Client");
    const again = await assignProgram(ws, saved.programId, other, new Date(), undefined, "PAUSED");
    const days = async (assignmentId: string) => {
      const a = await prisma.programAssignment.findUniqueOrThrow({ where: { id: assignmentId }, select: { startDate: true, assignedWorkouts: { orderBy: [{ scheduledDate: "asc" }, { order: "asc" }], select: { name: true, scheduledDate: true } } } });
      return a.assignedWorkouts.map((w) => `${w.name}+${Math.round((w.scheduledDate.getTime() - a.startDate.getTime()) / 86_400_000)}`);
    };
    expect(await days(again.id)).toEqual(await days(r.assignmentId));
    // Assigning the original afterwards still works (it is the client's own copy).
    expect(await assignDraftPlan({ clientId: id, assignmentId: r.assignmentId, startDate: day })).toEqual({ ok: true });
  }, 120_000);

  it("intake's program dropdown makes a draft: the live plan stays live", async () => {
    const { saveIntake } = await import("./intake");
    const id = await client("Intake Client");
    const live = await withLivePlan(id);
    const program = await libraryProgram("Intake library program");
    const r = await saveIntake({ clientId: id, tag: "Strength", notes: "Bad left knee. 4 days a week.", programId: program, startDate: day });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.assignmentId).toBeTruthy();
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: r.assignmentId! }, select: { status: true } })).toEqual({ status: "PAUSED" });
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: live }, select: { status: true } })).toEqual({ status: "ACTIVE" });
  }, 120_000);

  it("draftFromTemplate is a draft from the start", async () => {
    const { draftFromTemplate } = await import("./coach-plan");
    const id = await client("Template Client");
    const live = await withLivePlan(id);
    const program = await libraryProgram("Template program");
    const r = await draftFromTemplate({ programId: program, clientId: id, startDate: day });
    if (!r.ok) throw new Error(r.error);
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: r.assignmentId }, select: { status: true } })).toEqual({ status: "PAUSED" });
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: live }, select: { status: true } })).toEqual({ status: "ACTIVE" });
  }, 120_000);

  it("a self-serve coach at the day's 25 AI requests gets the cap message, and nothing is written", async () => {
    const { writeDraftPlan } = await import("./coach-plan");
    const { SIGNUP_MARK } = await import("@/lib/coach/self-serve-rules");
    const sws = (await prisma.workspace.create({ data: { name: "coach-plan-gen self-serve" }, select: { id: true } })).id;
    const sc = (await prisma.user.create({ data: { email: `${tag}-ss@guest.atlas.app`, name: "SS", role: "TRAINER", workspaceId: sws }, select: { id: true } })).id;
    const cid = (await prisma.clientProfile.create({ data: { workspaceId: sws, fullName: "Capped Client", status: "ACTIVE" }, select: { id: true } })).id;
    await prisma.auditLog.create({ data: { workspaceId: sws, actorUserId: sc, actorRole: "TRAINER", transport: "http", tool: SIGNUP_MARK, argsHash: "x", outcome: "ok" } });
    await prisma.usageLog.createMany({ data: Array.from({ length: 25 }, () => ({ workspaceId: sws, userId: sc, feature: "x", model: "m", inputTokens: 1, outputTokens: 1, costCents: 0 })) });
    const before = ai.calls.length;
    // A real (non-guest) self-serve coach: the session's address is not a guest one.
    const was = current.user;
    current.user = { id: sc, email: `${tag}-ss@test.invalid`, role: "TRAINER", workspaceId: sws, name: "SS" };
    try {
      const r = await writeDraftPlan({ clientId: cid, prompt: "4 days a week" });
      expect(r).toEqual({ ok: false, error: "That's today's 25 AI requests. More tomorrow.", code: "ai_cap" });
    } finally {
      current.user = was;
      const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
      await deleteGuestWorkspace(sws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
    }
    expect(ai.calls.length).toBe(before);
    expect(await prisma.programAssignment.count({ where: { clientId: cid } })).toBe(0);
  }, 120_000);

  it("the demo (a guest coach) never calls the AI", async () => {
    const { writeDraftPlan } = await import("./coach-plan");
    const id = await client("Demo Client");
    const was = current.user;
    current.user = { ...was!, email: `${tag}-demo@guest.atlas.app` };
    const before = ai.calls.length;
    try {
      expect(await writeDraftPlan({ clientId: id, prompt: "4 days a week" })).toEqual({ ok: false, error: "Not available in the demo" });
    } finally {
      current.user = was;
    }
    expect(ai.calls.length).toBe(before);
  }, 120_000);
});

describe.skipIf(!RUN)("the athlete's own AI plan (buildCustomPlan) is unchanged", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let ws = "";

  beforeAll(async () => {
    process.env.ANTHROPIC_API_KEY = "test-key-not-real";
    ({ prisma } = await import("@/lib/db/client"));
    ws = (await prisma.workspace.create({ data: { name: "custom-plan regression" }, select: { id: true } })).id;
  });
  afterAll(async () => {
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    if (ws) await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
  }, 60_000);

  it("live at once, a library program, the same message and rows as before", async () => {
    const { buildCustomPlan } = await import("@/lib/plan/custom-plan");
    const { OUTLINE_SYSTEM, outlineUserMessage } = await import("@/lib/plan/custom-goal");
    const { DEFAULT_PREFS } = await import("@/lib/plan/generator");
    const user = (await prisma.user.create({ data: { email: `${Date.now().toString(36)}-athlete@guest.atlas.app`, name: "A", role: "CLIENT", workspaceId: ws }, select: { id: true } })).id;
    const cid = (await prisma.clientProfile.create({ data: { workspaceId: ws, userId: user, fullName: "Athlete", status: "ACTIVE" }, select: { id: true } })).id;
    const { assignProgram, upsertProgram } = await import("@/lib/db/programs");
    const ex = await prisma.exercise.findFirstOrThrow({ where: { name: "Back Squat", workspaceId: null }, select: { id: true } });
    const old = await upsertProgram(ws, { name: "Old", blocks: [{ name: "W", order: 1, weeks: 1, workouts: [{ name: "A", dayOfWeek: 1, order: 1, exercises: [{ exerciseId: ex.id, order: 1, prescribedSets: [{ setNumber: 1, repMin: 5, repMax: 5 }] }] }] }] });
    const earlier = await assignProgram(ws, old.id, cid, new Date());

    ai.calls.length = 0;
    ai.replies.push(outline("Run and lift"));
    const prefs = { ...DEFAULT_PREFS, goalText: "train 3 days around a bad knee" };
    const r = await buildCustomPlan({ workspaceId: ws, clientId: cid, userId: user, prefs, startDate: new Date() });
    expect(r?.name).toBe("Run and lift");
    expect(ai.calls).toEqual([{ system: OUTLINE_SYSTEM, user: outlineUserMessage(prefs) }]);
    const a = await prisma.programAssignment.findUniqueOrThrow({
      where: { id: r!.assignmentId },
      select: { status: true, goalText: true, lighterWeeks: true, weekNotes: true, sourceProgram: { select: { isTemplate: true, durationWeeks: true } }, _count: { select: { assignedWorkouts: true } } },
    });
    expect(a).toEqual({
      status: "ACTIVE",
      goalText: "train 3 days around a bad knee",
      lighterWeeks: null,
      weekNotes: [{ week: 1, title: "Coach note", text: "No deep knee bends or jumps for the knee: hinges and bridges instead.", by: "Atlas" }],
      sourceProgram: { isTemplate: true, durationWeeks: 4 },
      _count: { assignedWorkouts: 8 },
    });
    expect(await prisma.assignedWorkoutExercise.count({ where: { assignedWorkout: { programAssignmentId: r!.assignmentId } } })).toBe(16);
    expect(await prisma.programAssignment.findUniqueOrThrow({ where: { id: earlier.id }, select: { status: true } })).toEqual({ status: "COMPLETED" });
    for (let i = 0; i < 50 && (await prisma.usageLog.count({ where: { workspaceId: ws } })) === 0; i++) await new Promise((res) => setTimeout(res, 50));
    expect(await prisma.usageLog.findMany({ where: { workspaceId: ws }, select: { userId: true, feature: true } })).toEqual([{ userId: user, feature: "custom-plan" }]);
  }, 120_000);
});
