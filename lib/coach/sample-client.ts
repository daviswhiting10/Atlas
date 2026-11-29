/**
 * One sample client for a real coach's workspace, so a new coach's dashboard and block report aren't empty on day
 * one: "Sample Client" (no email, no login), on a generated plan that started 29 days ago, with every session up to
 * yesterday logged. Built by the demo's own builder (addDemoClient in lib/guest.ts). Refuses anyone who isn't a
 * real coach, and a second run. scripts/coach-sample/seed-coach-sample.ts is the way in.
 */

import { prisma } from "@/lib/db/client";
import { addDemoClient, DEMO_PREFS, GUEST_EMAIL_DOMAIN } from "@/lib/guest";
import { ensureCatalog } from "@/lib/plan/persist";

export const SAMPLE_NAME = "Sample Client";
/** Block 1 runs days 29..2 ago, so it has ended in every timezone by the time the coach looks. */
export const SAMPLE_PLAN_DAYS_AGO = 29;

export type SampleResult =
  | { ok: true; workspaceId: string; clientId: string; assignmentId: string }
  | { ok: false; reason: string };

export async function addSampleClient(email: string, now = new Date()): Promise<SampleResult> {
  const address = email.trim().toLowerCase();
  if (!address) return { ok: false, reason: "no email given" };
  if (address.endsWith(`@${GUEST_EMAIL_DOMAIN}`)) return { ok: false, reason: "that is a guest account" };
  const coach = await prisma.user.findUnique({ where: { email: address }, select: { role: true, workspaceId: true } });
  if (!coach) return { ok: false, reason: "no account with that email" };
  if (coach.role !== "TRAINER") return { ok: false, reason: `the account is ${coach.role}, not TRAINER` };
  if (!coach.workspaceId) return { ok: false, reason: "the coach has no workspace" };
  const workspaceId = coach.workspaceId;
  // Their own workspace only: never one shared with another coach (the owner's, say).
  const coaches = await prisma.user.count({ where: { workspaceId, role: { in: ["TRAINER", "ADMIN"] } } });
  if (coaches !== 1) return { ok: false, reason: `the workspace has ${coaches} coaches, not 1` };
  // Once only, even if the coach has since deleted it.
  if (await prisma.clientProfile.findFirst({ where: { workspaceId, fullName: SAMPLE_NAME }, select: { id: true } })) {
    return { ok: false, reason: "this coach already has a sample client" };
  }

  const today = new Date(now);
  today.setHours(0, 0, 0, 0);
  await ensureCatalog(); // outside the transaction, as createDemo does
  const made = await prisma.$transaction(
    (tx) =>
      addDemoClient(
        { workspaceId, name: SAMPLE_NAME, prefs: DEMO_PREFS, planDaysAgo: SAMPLE_PLAN_DAYS_AGO, seed: 11, skip: [5], today, unseenAfter: new Date(today.getTime() - 4 * 86_400_000) },
        tx
      ),
    { timeout: 60_000, maxWait: 10_000 }
  );
  return { ok: true, workspaceId, clientId: made.clientId, assignmentId: made.assignmentId! };
}
