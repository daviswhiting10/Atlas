/**
 * Opening the app (the home-screen icon opens "/", and a signed-in "/" comes here through /launch): a plan session started
 * today and not finished goes straight back into its logger; anything else goes home as before. Decided on the server
 * from the database, nothing kept on the phone, so it holds after iOS has thrown the page away.
 *
 * A client's own profile, or a coach's own training profile ("My training"); never anyone else's. Guests go home (the
 * route policy never sends them here). A coach with no training profile goes home, and none is created here.
 */
import { prisma } from "@/lib/db/client";
import { homeFor } from "@/lib/auth/route-policy";
import { isGuestEmail } from "@/lib/guest-rules";
import { sessionInProgress } from "./in-progress";

export type LaunchUser = { id?: string; role?: string; email?: string | null; workspaceId?: string; clientProfileId?: string };

/** The athlete profile this login trains as, without creating one. */
async function ownProfile(user: LaunchUser): Promise<string | null> {
  if (!user.id || !user.workspaceId) return null;
  if (user.role === "CLIENT") {
    if (!user.clientProfileId) return null;
    const p = await prisma.clientProfile.findFirst({ where: { id: user.clientProfileId, workspaceId: user.workspaceId, deletedAt: null }, select: { id: true } });
    return p?.id ?? null;
  }
  const p = await prisma.clientProfile.findFirst({ where: { userId: user.id, workspaceId: user.workspaceId }, select: { id: true } });
  return p?.id ?? null;
}

/** Where opening the app lands: the logger of today's unfinished session, else home. */
export async function launchPath(user: LaunchUser, timeZone: string, now = new Date()): Promise<string> {
  const home = homeFor(user.role ?? "TRAINER");
  if (user.email && isGuestEmail(user.email)) return home;
  const clientId = await ownProfile(user);
  if (!clientId) return home;
  const open = await sessionInProgress(clientId, timeZone, now);
  return open ? `/workouts/${open.id}` : home;
}
