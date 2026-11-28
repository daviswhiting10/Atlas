/**
 * Change the calendar day a session is on (Tuesday's workout was really done on Wednesday): the app's Change date and the
 * MCP move_session tool both call this. Only the day moves: its plan day, sets and notes stay, and the time of day it was
 * finished and its length are kept. Days are calendar days in `timeZone`; never into the future.
 *
 * Scoping is the caller's job: `clientId` is put in the query, so another client's session is "not found".
 */

import { prisma } from "@/lib/db/client";
import { localDay } from "@/lib/athlete/sessions";
import { dayToDate } from "./day";

export type MoveResult =
  | { ok: true; workoutLogId: string; from: string; to: string; name: string }
  | { ok: false; kind: "not_found" | "invalid"; error: string };

export async function moveSessionDate(input: { clientId: string; workoutLogId: string; day: string; timeZone: string; now?: Date }): Promise<MoveResult> {
  const { day, timeZone } = input;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(day) || day < "2000-01-01" || Number.isNaN(Date.parse(`${day}T12:00:00Z`))) return { ok: false, kind: "invalid", error: "Pick a date." };
  if (day > localDay(input.now ?? new Date(), timeZone)) return { ok: false, kind: "invalid", error: "That day hasn't happened yet." };
  const log = await prisma.workoutLog.findFirst({
    where: { id: input.workoutLogId, clientId: input.clientId },
    select: { id: true, date: true, completedAt: true, title: true, assignedWorkout: { select: { name: true } } },
  });
  if (!log) return { ok: false, kind: "not_found", error: "That session isn't there." };
  const from = localDay(log.date, timeZone);
  if (from === day) return { ok: false, kind: "invalid", error: "It's already on that day." };
  const days = Math.round((Date.parse(`${day}T12:00:00Z`) - Date.parse(`${from}T12:00:00Z`)) / 86_400_000);
  await prisma.workoutLog.update({
    where: { id: log.id },
    data: { date: dayToDate(day, timeZone), ...(log.completedAt ? { completedAt: new Date(log.completedAt.getTime() + days * 86_400_000) } : {}) },
  });
  return { ok: true, workoutLogId: log.id, from, to: day, name: log.assignedWorkout?.name ?? log.title ?? "Off-plan session" };
}
