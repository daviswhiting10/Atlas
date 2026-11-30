import { prisma } from "@/lib/db/client";
import { localDay } from "@/lib/athlete/sessions";
import { isLoggedSet } from "@/lib/history/days";
import { sessionMinutes } from "@/lib/sessions/length";
import type { OffPlanSession } from "./off-plan";

const DAY_MS = 86_400_000;
const at = (day: string, k = 0) => new Date(Date.parse(`${day}T00:00:00Z`) + k * DAY_MS);

/**
 * The athlete's finished sessions that are no plan workout (nothing attached to a plan day) on the days from `from` up to
 * but not including `to` ("yyyy-mm-dd", their calendar days), each on the day it was done in their timezone, the way
 * History counts it. Bounded: the Plan calendar asks for a few weeks at a time. Only their own.
 */
export async function loadOffPlanSessions({ clientId, workspaceId, timeZone, from, to }: { clientId: string; workspaceId: string; timeZone: string; from: string; to: string }): Promise<OffPlanSession[]> {
  const rows = await prisma.workoutLog.findMany({
    // A day in any timezone is within a day of the same UTC dates: read a day wider each side, then keep the exact days.
    where: { clientId, client: { workspaceId }, completedAt: { not: null }, assignedWorkoutId: null, date: { gte: at(from, -1), lt: at(to, 1) } },
    orderBy: [{ date: "asc" }, { id: "asc" }],
    select: { id: true, date: true, title: true, durationMin: true, totalMin: true, source: true, sets: { select: { reps: true, completed: true } } },
  });
  return rows
    .map((r) => ({
      id: r.id,
      day: localDay(r.date, timeZone),
      title: r.title ?? "Workout",
      href: r.source === "OFF_PLAN" ? `/workouts/new?session=${r.id}` : null,
      // The whole length when kept (a walk beside lifts), as History shows it.
      minutes: sessionMinutes(r),
      sets: r.sets.filter((s) => isLoggedSet({ ...s, exerciseId: null, weight: null })).length,
    }))
    .filter((s) => s.day >= from && s.day < to);
}

/** The day of the athlete's earliest such session, or null: how far back Prev on the calendar may go (one small query). */
export async function firstOffPlanDay({ clientId, workspaceId, timeZone }: { clientId: string; workspaceId: string; timeZone: string }): Promise<string | null> {
  const r = await prisma.workoutLog.findFirst({ where: { clientId, client: { workspaceId }, completedAt: { not: null }, assignedWorkoutId: null }, orderBy: { date: "asc" }, select: { date: true } });
  return r ? localDay(r.date, timeZone) : null;
}
