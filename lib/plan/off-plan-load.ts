import { prisma } from "@/lib/db/client";
import { localDay } from "@/lib/athlete/sessions";
import { isLoggedSet } from "@/lib/history/days";
import type { OffPlanSession } from "./off-plan";

/**
 * The athlete's finished sessions that are no plan workout (nothing attached to a plan day), each on the day it was done in
 * their timezone, the way History counts it. Only their own.
 */
export async function loadOffPlanSessions({ clientId, workspaceId, timeZone }: { clientId: string; workspaceId: string; timeZone: string }): Promise<OffPlanSession[]> {
  const rows = await prisma.workoutLog.findMany({
    where: { clientId, client: { workspaceId }, completedAt: { not: null }, assignedWorkoutId: null },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    select: { id: true, date: true, title: true, durationMin: true, source: true, sets: { select: { reps: true, completed: true } } },
  });
  return rows.map((r) => ({
    id: r.id,
    day: localDay(r.date, timeZone),
    title: r.title ?? "Workout",
    href: r.source === "OFF_PLAN" ? `/workouts/new?session=${r.id}` : null,
    minutes: r.durationMin,
    sets: r.sets.filter((s) => isLoggedSet({ ...s, exerciseId: null, weight: null })).length,
  }));
}
