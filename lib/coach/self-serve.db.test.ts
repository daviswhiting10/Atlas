/**
 * The self-serve coach sign-up and its limits, on a real database: sign-up → a TRAINER with their own workspace and
 * TrainerProfile → the sample client → 3 real clients, and the 4th refused. A coach made any other way has no limits.
 *
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/coach/self-serve.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const RUN = !!process.env.ATLAS_DB_TEST;

describe.skipIf(!RUN)("self-serve coaches", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let self: typeof import("./self-serve");
  let limits: typeof import("./self-serve-limits");
  let rules: typeof import("./self-serve-rules");
  let createClient: typeof import("@/lib/db/clients").createClient;
  let updateClient: typeof import("@/lib/db/clients").updateClient;
  const tag = `ss${Date.now().toString(36)}`; // its own prefix: the cleanup renames every login starting with it
  const email = `${tag}-coach@self-serve-test.invalid`;
  const workspaces: string[] = [];
  const ip = `test-${tag}`;
  let coach: { userId: string; workspaceId: string; sampleClientId: string | null };

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    self = await import("./self-serve");
    limits = await import("./self-serve-limits");
    rules = await import("./self-serve-rules");
    ({ createClient, updateClient } = await import("@/lib/db/clients"));
    coach = await self.createSelfServeCoach({ name: "  Sam  ", email: email.toUpperCase(), passwordHash: "not-a-real-hash" });
    workspaces.push(coach.workspaceId);
  }, 120_000);

  afterAll(async () => {
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    const { GUEST_EMAIL_DOMAIN } = await import("@/lib/guest");
    const users = await prisma.user.findMany({ where: { email: { startsWith: tag } }, select: { id: true } });
    await Promise.all(users.map((u, i) => prisma.user.update({ where: { id: u.id }, data: { email: `${tag}-${i}@${GUEST_EMAIL_DOMAIN}` } })));
    for (const ws of workspaces) await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
    const { throttleKey } = await import("@/lib/auth/throttle");
    await prisma.authThrottle.deleteMany({ where: { key: throttleKey("coachSignupIp", ip) } });
  }, 60_000);

  it("signs up a TRAINER with their own workspace, a TrainerProfile and the marker", async () => {
    const user = await prisma.user.findUniqueOrThrow({ where: { id: coach.userId }, select: { name: true, email: true, role: true, workspaceId: true, passwordHash: true, trainerProfile: { select: { id: true } } } });
    expect(user).toMatchObject({ name: "Sam", email, role: "TRAINER", workspaceId: coach.workspaceId, passwordHash: "not-a-real-hash" });
    expect(user.trainerProfile).not.toBeNull();
    expect(await prisma.user.count({ where: { workspaceId: coach.workspaceId } })).toBe(1);
    expect(await limits.selfServeMark(coach.workspaceId)).toEqual({ sampleClientId: coach.sampleClientId });
  });

  it("gives them the sample client, with sessions, which doesn't count toward the 3", async () => {
    expect(coach.sampleClientId).toBeTruthy();
    const sample = await prisma.clientProfile.findUniqueOrThrow({ where: { id: coach.sampleClientId! }, select: { fullName: true, workspaceId: true, _count: { select: { workoutLogs: true } } } });
    expect(sample).toMatchObject({ fullName: "Sample Client", workspaceId: coach.workspaceId });
    expect(sample._count.workoutLogs).toBeGreaterThanOrEqual(12);
    expect(await limits.clientRoom(coach.workspaceId)).toEqual({ used: 0, limit: 3 });
  });

  it("adds 3 real clients, then refuses the 4th with \"3 of 3 clients\"", async () => {
    for (let i = 1; i <= 3; i++) await createClient(coach.workspaceId, { fullName: `Client ${i}`, status: "ACTIVE" });
    expect(await limits.clientRoom(coach.workspaceId)).toEqual({ used: 3, limit: 3 });
    await expect(createClient(coach.workspaceId, { fullName: "Client 4", status: "ACTIVE" })).rejects.toThrow(rules.ClientLimitError);
    await expect(createClient(coach.workspaceId, { fullName: "Client 4" })).rejects.toThrow("3 of 3 clients");
    expect(await prisma.clientProfile.count({ where: { workspaceId: coach.workspaceId, fullName: "Client 4" } })).toBe(0);
  });

  it("churn one, add one, then refuses making the churned one active again; the sample client is never limited", async () => {
    const first = await prisma.clientProfile.findFirstOrThrow({ where: { workspaceId: coach.workspaceId, fullName: "Client 1" }, select: { id: true } });
    await updateClient(first.id, coach.workspaceId, { status: "CHURNED" });
    expect(await limits.clientRoom(coach.workspaceId)).toEqual({ used: 2, limit: 3 });
    await createClient(coach.workspaceId, { fullName: "Client 5", status: "ACTIVE" });
    for (const status of ["ACTIVE", "AT_RISK", "PROSPECT"] as const) {
      await expect(updateClient(first.id, coach.workspaceId, { status })).rejects.toThrow("3 of 3 clients. That's the limit for now.");
    }
    expect((await prisma.clientProfile.findUniqueOrThrow({ where: { id: first.id }, select: { status: true } })).status).toBe("CHURNED");
    // Other edits to the churned client, and to the sample client's status, still go through.
    await expect(updateClient(first.id, coach.workspaceId, { phone: "555" })).resolves.toMatchObject({ count: 1 });
    await updateClient(coach.sampleClientId!, coach.workspaceId, { status: "CHURNED" });
    await expect(updateClient(coach.sampleClientId!, coach.workspaceId, { status: "ACTIVE" })).resolves.toMatchObject({ count: 1 });
  });

  it("caps the account's AI calls a day; a coach made any other way has neither limit", async () => {
    const other = await prisma.workspace.create({ data: { name: "self-serve test: hand-made coach" }, select: { id: true } });
    workspaces.push(other.id);
    const hand = await prisma.user.create({ data: { email: `${tag}-hand@self-serve-test.invalid`, role: "TRAINER", workspaceId: other.id }, select: { id: true } });
    for (let i = 1; i <= 4; i++) await createClient(other.id, { fullName: `Hand ${i}` });
    expect(await limits.clientRoom(other.id)).toBeNull();
    const hand1 = await prisma.clientProfile.findFirstOrThrow({ where: { workspaceId: other.id, fullName: "Hand 1" }, select: { id: true } });
    await updateClient(hand1.id, other.id, { status: "CHURNED" });
    await createClient(other.id, { fullName: "Hand 5" });
    await expect(updateClient(hand1.id, other.id, { status: "ACTIVE" })).resolves.toMatchObject({ count: 1 });

    const prev = process.env.ATLAS_AI_DAILY_CAP;
    process.env.ATLAS_AI_DAILY_CAP = "1";
    try {
      await expect(limits.assertAICap(coach.workspaceId, coach.userId)).resolves.toBeUndefined();
      const row = { feature: "test", model: "test", inputTokens: 1, outputTokens: 1, costCents: 0 };
      await prisma.usageLog.create({ data: { ...row, workspaceId: coach.workspaceId, userId: coach.userId } });
      await prisma.usageLog.create({ data: { ...row, workspaceId: other.id, userId: hand.id } });
      await expect(limits.assertAICap(coach.workspaceId, coach.userId)).rejects.toThrow("That's today's 1 AI requests. More tomorrow.");
      await expect(limits.assertAICap(other.id, hand.id)).resolves.toBeUndefined();
      // A call from more than a day ago no longer counts.
      await expect(limits.assertAICap(coach.workspaceId, coach.userId, new Date(Date.now() + rules.DAY_MS + 1000))).resolves.toBeUndefined();
    } finally {
      if (prev === undefined) delete process.env.ATLAS_AI_DAILY_CAP;
      else process.env.ATLAS_AI_DAILY_CAP = prev;
    }
  });

  it("caps a guest at 5 AI calls a day: the 6th is refused, and an old call no longer counts", async () => {
    const ws = await prisma.workspace.create({ data: { name: "self-serve test: guest" }, select: { id: true } });
    workspaces.push(ws.id);
    const guest = await prisma.user.create({ data: { email: `${tag}-guest@self-serve-test.invalid`, role: "CLIENT", workspaceId: ws.id }, select: { id: true } });
    const row = { feature: "test", model: "test", inputTokens: 1, outputTokens: 1, costCents: 0, workspaceId: ws.id, userId: guest.id };
    for (let i = 0; i < 5; i++) {
      await expect(limits.assertGuestAICap(guest.id)).resolves.toBeUndefined();
      await prisma.usageLog.create({ data: row });
    }
    await expect(limits.assertGuestAICap(guest.id)).rejects.toThrow("That's today's 5 AI requests. More tomorrow.");
    await expect(limits.assertGuestAICap(guest.id, new Date(Date.now() + rules.DAY_MS + 1000))).resolves.toBeUndefined();
  });

  it("lets one connection sign up 3 coaches an hour, then refuses", async () => {
    for (let i = 0; i < 3; i++) await self.assertSignupCapacity(ip);
    await expect(self.assertSignupCapacity(ip)).rejects.toThrow(self.SignupBusyError);
  });
});
