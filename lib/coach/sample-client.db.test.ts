/**
 * The sample client a real coach gets: once only, only for a real coach in their own workspace, and with enough
 * history that the dashboard and the first block report have something to show.
 *
 *   scripts/local-db.sh run env ATLAS_DB_TEST=1 npx vitest run lib/coach/sample-client.db.test.ts
 */
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";

vi.mock("react", async (orig) => ({ ...(await orig<typeof import("react")>()), cache: <T,>(fn: T) => fn }));

const RUN = !!process.env.ATLAS_DB_TEST;

describe.skipIf(!RUN)("addSampleClient", () => {
  let prisma: typeof import("@/lib/db/client").prisma;
  let addSampleClient: typeof import("./sample-client").addSampleClient;
  const tag = Date.now().toString(36);
  const coachEmail = `${tag}-coach@sample-test.invalid`;
  const workspaces: string[] = [];

  async function workspace() {
    const id = (await prisma.workspace.create({ data: { name: "sample-client test" }, select: { id: true } })).id;
    workspaces.push(id);
    return id;
  }

  beforeAll(async () => {
    ({ prisma } = await import("@/lib/db/client"));
    ({ addSampleClient } = await import("./sample-client"));
    await prisma.user.create({ data: { email: coachEmail, name: "Coach", role: "TRAINER", workspaceId: await workspace() } });
  }, 60_000);

  afterAll(async () => {
    // The guest cleanup removes a workspace whose logins are all guests: make the test logins guests first.
    const { deleteGuestWorkspace } = await import("@/lib/guest-cleanup");
    const { GUEST_EMAIL_DOMAIN } = await import("@/lib/guest");
    const users = await prisma.user.findMany({ where: { email: { startsWith: tag } }, select: { id: true } });
    await Promise.all(users.map((u, i) => prisma.user.update({ where: { id: u.id }, data: { email: `${tag}-${i}@${GUEST_EMAIL_DOMAIN}` } })));
    for (const ws of workspaces) await deleteGuestWorkspace(ws, { ttlMs: 0, includeAthletes: true }).catch((e) => console.error("cleanup failed", e));
  }, 60_000);

  it("adds one sample client with a plan, four weeks of sessions up to yesterday, and a block report", async () => {
    const made = await addSampleClient(coachEmail.toUpperCase());
    if (!made.ok) throw new Error(made.reason);
    const client = await prisma.clientProfile.findUniqueOrThrow({ where: { id: made.clientId }, select: { fullName: true, email: true, userId: true, workspaceId: true } });
    expect(client).toEqual({ fullName: "Sample Client", email: null, userId: null, workspaceId: made.workspaceId });

    const logs = await prisma.workoutLog.findMany({ where: { clientId: made.clientId }, select: { date: true, completedAt: true, _count: { select: { sets: true } } }, orderBy: { date: "asc" } });
    expect(logs.length).toBeGreaterThanOrEqual(12);
    expect(logs.every((l) => l.completedAt && l._count.sets > 0)).toBe(true);
    const today = new Date();
    today.setHours(0, 0, 0, 0);
    expect(logs.at(-1)!.date.getTime()).toBeLessThan(today.getTime());
    expect(logs.at(-1)!.date.getTime()).toBeGreaterThan(today.getTime() - 3 * 86_400_000);

    const { listReports, loadReport } = await import("@/lib/report/load");
    for (const tz of ["UTC", "America/New_York", "Pacific/Auckland"]) {
      const reports = await listReports(made.clientId, made.workspaceId, tz);
      expect(reports.map((r) => r.block)).toEqual([1]);
    }
    const report = await loadReport({ assignmentId: made.assignmentId, block: 1, viewer: { role: "TRAINER", workspaceId: made.workspaceId }, timeZone: "UTC" });
    expect(report).not.toBeNull();
  }, 120_000);

  it("refuses a second run", async () => {
    expect(await addSampleClient(coachEmail)).toEqual({ ok: false, reason: "this coach already has a sample client" });
  });

  it("refuses anyone who isn't a coach of their own workspace", async () => {
    const ws = await workspace();
    await prisma.user.create({ data: { email: `${tag}-client@sample-test.invalid`, role: "CLIENT", workspaceId: ws } });
    await prisma.user.create({ data: { email: `${tag}-a@sample-test.invalid`, role: "TRAINER", workspaceId: ws } });
    await prisma.user.create({ data: { email: `${tag}-b@sample-test.invalid`, role: "TRAINER", workspaceId: ws } });
    expect((await addSampleClient(`${tag}-client@sample-test.invalid`)).ok).toBe(false);
    expect(await addSampleClient(`${tag}-a@sample-test.invalid`)).toEqual({ ok: false, reason: "the workspace has 2 coaches, not 1" });
    expect(await addSampleClient(`${tag}-nobody@sample-test.invalid`)).toEqual({ ok: false, reason: "no account with that email" });
    const { GUEST_EMAIL_DOMAIN } = await import("@/lib/guest");
    expect(await addSampleClient(`x@${GUEST_EMAIL_DOMAIN}`)).toEqual({ ok: false, reason: "that is a guest account" });
    expect(await prisma.clientProfile.count({ where: { workspaceId: ws } })).toBe(0);
  });
});
