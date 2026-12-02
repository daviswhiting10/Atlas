/**
 * The athlete's plan session in progress, read from the database: started today (in their timezone), not finished, with a
 * set ticked, on a workout of their active plan that isn't skipped. The same rule Today's Resume uses (lib/plan/schedule
 * startedToday), for the places that don't load the whole plan: + Log's Continue and opening the app (/launch).
 * Own data only: always by the athlete's own profile id, never by anything a request says.
 */
import { prisma } from "@/lib/db/client";
import { localDay } from "@/lib/athlete/sessions";
import { startedToday } from "@/lib/plan/schedule";
import { STARTED_AT, STARTED_AT_SELECT, startedAtOf } from "./started-at";

export type InProgress = { id: string; name: string; startedAt: string };

/** A day and a half back covers "today" in every timezone; the day itself is checked in the athlete's zone. */
const LOOKBACK_MS = 36 * 3_600_000;

export async function sessionInProgress(clientId: string, timeZone: string, now = new Date()): Promise<InProgress | null> {
  const rows = await prisma.workoutLog.findMany({
    where: {
      clientId,
      completedAt: null,
      assignedWorkoutId: { not: null },
      sets: { some: { completed: true } },
      assignedWorkout: { status: { not: "SKIPPED" }, programAssignment: { clientId, status: "ACTIVE" } },
      [STARTED_AT]: { gte: new Date(now.getTime() - LOOKBACK_MS) },
    },
    orderBy: { [STARTED_AT]: "desc" },
    take: 5,
    select: { assignedWorkoutId: true, ...STARTED_AT_SELECT, assignedWorkout: { select: { name: true } } },
  });
  const today = localDay(now, timeZone);
  const hit = rows.find((r) => startedToday(startedAtOf(r), today, timeZone));
  return hit?.assignedWorkoutId ? { id: hit.assignedWorkoutId, name: hit.assignedWorkout?.name ?? "Workout", startedAt: startedAtOf(hit).toISOString() } : null;
}
