/**
 * The two limits only self-serve coaches have (3 clients, a daily AI cap), read from the database.
 *
 * How self-serve coaches are told apart, with no schema change: the sign-up (lib/coach/self-serve.ts) writes one
 * AuditLog row (tool = SIGNUP_MARK) in the same transaction as the account. A workspace with that row is self-serve;
 * every other workspace (the owner's, Thomas's, anyone made by hand or by a script) has none, so it is never limited.
 * The row's clientId is the sample client, which is why the sample never counts toward the 3.
 *
 * Imports only the database and the pure rules: lib/ai/client.ts imports this.
 */

import type { Prisma } from "@/app/generated/prisma/client";
import { prisma } from "@/lib/db/client";
import { ROSTER } from "@/lib/db/roster";
import { AICapError, ClientLimitError, DAY_MS, GUEST_AI_PER_DAY, SELF_SERVE, SIGNUP_MARK, aiCapFrom, overAICap, roomForClient } from "./self-serve-rules";

/** The sign-up's marker row for this workspace, or null (not self-serve: no limits). */
export async function selfServeMark(workspaceId: string, db: Pick<typeof prisma, "auditLog"> = prisma): Promise<{ sampleClientId: string | null } | null> {
  const row = await db.auditLog.findFirst({ where: { workspaceId, tool: SIGNUP_MARK }, select: { clientId: true } });
  return row ? { sampleClientId: row.clientId } : null;
}

/** Clients that count toward the limit: the roster (not a coach's own My training), not deleted, not churned, not the sample. */
export function countedClients(workspaceId: string, sampleClientId: string | null): Prisma.ClientProfileWhereInput {
  return { workspaceId, deletedAt: null, status: { not: "CHURNED" }, ...ROSTER, ...(sampleClientId ? { NOT: { id: sampleClientId } } : {}) };
}

/** "N of 3" for a self-serve workspace; null for every other (no limit, nothing shown). */
export async function clientRoom(workspaceId: string, db: Pick<typeof prisma, "auditLog" | "clientProfile"> = prisma): Promise<{ used: number; limit: number } | null> {
  const mark = await selfServeMark(workspaceId, db);
  if (!mark) return null;
  const used = await db.clientProfile.count({ where: countedClients(workspaceId, mark.sampleClientId) });
  return { used, limit: SELF_SERVE.freeClients };
}

/** Throws ClientLimitError when a self-serve workspace already has its free clients. `db` may be a transaction. */
export async function assertRoomForClient(workspaceId: string, db: Pick<typeof prisma, "clientProfile"> = prisma): Promise<void> {
  const mark = await selfServeMark(workspaceId);
  if (!mark) return;
  const used = await db.clientProfile.count({ where: countedClients(workspaceId, mark.sampleClientId) });
  if (!roomForClient(used, SELF_SERVE.freeClients)) throw new ClientLimitError(SELF_SERVE.freeClients);
}

/**
 * Throws ClientLimitError when this status change would make a churned client count again (Churned → Active, At risk
 * or Prospect) and a self-serve workspace already has its free clients. The sample client never counts.
 */
export async function assertRoomForStatus(clientId: string, workspaceId: string, status: string | undefined): Promise<void> {
  if (status === undefined || status === "CHURNED") return;
  const mark = await selfServeMark(workspaceId);
  if (!mark) return;
  // Only a churned client on the roster (not the sample) starts counting again.
  const churned = await prisma.clientProfile.count({ where: { ...countedClients(workspaceId, mark.sampleClientId), id: clientId, status: "CHURNED" } });
  if (churned === 0) return;
  const used = await prisma.clientProfile.count({ where: countedClients(workspaceId, mark.sampleClientId) });
  if (!roomForClient(used, SELF_SERVE.freeClients)) throw new ClientLimitError(SELF_SERVE.freeClients);
}

/**
 * Throws AICapError when this account, in a self-serve workspace, has made the day's AI calls (rolling 24 hours,
 * counted from UsageLog, which every AI call writes). Other workspaces are never counted. Called by lib/ai/client.ts
 * before every call, so it covers every AI route at once.
 */
export async function assertAICap(workspaceId: string | undefined, userId: string | undefined, now = new Date()): Promise<void> {
  if (!workspaceId) return;
  if (!(await selfServeMark(workspaceId))) return;
  const cap = aiCapFrom();
  const used = await prisma.usageLog.count({
    where: { workspaceId, ...(userId ? { userId } : {}), createdAt: { gte: new Date(now.getTime() - DAY_MS) } },
  });
  if (overAICap(used, cap)) throw new AICapError(cap);
}

/**
 * Throws AICapError (the same refusal, 429) when this guest has made the day's few AI calls (rolling 24 hours, from
 * UsageLog). Called by the one AI route guests may use: "What did you do?" (/api/sessions/from-prompt).
 */
export async function assertGuestAICap(userId: string, now = new Date()): Promise<void> {
  const used = await prisma.usageLog.count({ where: { userId, createdAt: { gte: new Date(now.getTime() - DAY_MS) } } });
  if (overAICap(used, GUEST_AI_PER_DAY)) throw new AICapError(GUEST_AI_PER_DAY);
}
