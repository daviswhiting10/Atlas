/**
 * The self-serve coach sign-up (/start/coach): the account, its marker row and the sample client. The limits that
 * marker turns on are in self-serve-limits.ts.
 */

import { createHash } from "crypto";
import { prisma } from "@/lib/db/client";
import { addSampleClient } from "@/lib/coach/sample-client";
import { POLICIES, record, throttleKey, waitFor } from "@/lib/auth/throttle";
import { SIGNUP_MARK, signupBusy } from "./self-serve-rules";

const HOUR_MS = 3_600_000;

export class SignupBusyError extends Error {}

/** Refuses (and counts nothing) when sign-ups are at their cap; otherwise counts this one against the connection. */
export async function assertSignupCapacity(ip: string, now = new Date()): Promise<void> {
  const ipKey = throttleKey("coachSignupIp", ip);
  const [recent, ipWait] = await Promise.all([
    prisma.auditLog.count({ where: { tool: SIGNUP_MARK, createdAt: { gte: new Date(now.getTime() - HOUR_MS) } } }),
    waitFor(ipKey, now),
  ]);
  if (signupBusy(recent, ipWait)) throw new SignupBusyError();
  await record(ipKey, POLICIES.coachSignupIp, now);
}

/**
 * A self-serve coach: their own workspace, a TRAINER login with a password (no email check: email can't be delivered
 * yet), a TrainerProfile and the marker row, all or nothing; then the sample client Thomas got. Rate limits and the
 * email/password checks are the caller's (lib/actions/coach-signup.ts).
 */
export async function createSelfServeCoach(input: { name: string; email: string; passwordHash: string; timeZone?: string | null; now?: Date }): Promise<{ userId: string; workspaceId: string; sampleClientId: string | null }> {
  const email = input.email.trim().toLowerCase();
  const name = input.name.trim().slice(0, 40);
  const made = await prisma.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({ data: { name: `${name} — coach` }, select: { id: true } });
    const user = await tx.user.create({
      data: { email, name, passwordHash: input.passwordHash, role: "TRAINER", workspaceId: workspace.id, emailVerified: null, timeZone: input.timeZone ?? null },
      select: { id: true },
    });
    await tx.trainerProfile.create({ data: { userId: user.id } });
    const mark = await tx.auditLog.create({
      data: {
        workspaceId: workspace.id,
        actorUserId: user.id,
        actorRole: "TRAINER",
        transport: "http",
        tool: SIGNUP_MARK,
        argsHash: createHash("sha256").update("").digest("hex"),
        outcome: "ok",
      },
      select: { id: true },
    });
    return { userId: user.id, workspaceId: workspace.id, markId: mark.id };
  });

  // The sample client (its own transaction, as the seed script runs it). If it fails the coach still has an account,
  // just an empty dashboard.
  let sampleClientId: string | null = null;
  try {
    const sample = await addSampleClient(email, input.now);
    if (sample.ok) {
      sampleClientId = sample.clientId;
      await prisma.auditLog.update({ where: { id: made.markId }, data: { clientId: sample.clientId } });
    } else {
      console.error("[coach sign-up] no sample client:", sample.reason);
    }
  } catch (err) {
    console.error("[coach sign-up] sample client failed:", err instanceof Error ? err.message : err);
  }
  return { userId: made.userId, workspaceId: made.workspaceId, sampleClientId };
}
