/**
 * The facts a coach's plan request sends about the client (lib/plan/client-context): their goal, their own plan's
 * settings if they ever made one, the coach's latest intake note, intake red flags and the lifts they logged in the last
 * 180 days. Read only; scoped to the client's workspace by the caller.
 */
import { prisma } from "@/lib/db/client";
import { liveExercise } from "@/lib/exercises/find";
import { INTAKE_NOTE_SOURCE } from "@/lib/clients/intake-source";
import { HISTORY_LINES, goalLabel, intakePrompt, type ClientFacts, type LoggedLift } from "./client-context";
import type { Prefs } from "./generator";

const HISTORY_DAYS = 180;

export async function loadClientFacts(client: { id: string; workspaceId: string }, now = new Date()): Promise<ClientFacts> {
  const [profile, note, intakes, history] = await Promise.all([
    prisma.clientProfile.findFirstOrThrow({ where: { id: client.id, workspaceId: client.workspaceId }, select: { fullName: true, primaryGoal: true, goalTargets: true } }),
    prisma.intakeForm.findFirst({ where: { clientId: client.id, sourceType: INTAKE_NOTE_SOURCE }, orderBy: { createdAt: "desc" }, select: { parsedData: true } }),
    prisma.intakeForm.findMany({ where: { clientId: client.id }, orderBy: { createdAt: "desc" }, take: 10, select: { redFlags: true } }),
    recentLifts(client, now),
  ]);
  const notes = (note?.parsedData as { notes?: unknown } | null)?.notes;
  // The newest intake that has red flags (an uploaded intake form; a coach's note has none).
  const flags = (intakes.find((i) => Array.isArray(i.redFlags) && i.redFlags.length > 0)?.redFlags ?? []) as Array<{ issue?: unknown }>;
  const prefs = (profile.goalTargets as { athlete?: { prefs?: Partial<Prefs> } } | null)?.athlete?.prefs;
  return {
    fullName: profile.fullName,
    primaryGoal: profile.primaryGoal,
    athletePrefs: prefs && typeof prefs === "object" ? prefs : null,
    intakeNote: typeof notes === "string" && notes.trim() ? notes.trim() : null,
    redFlags: flags.map((f) => (typeof f?.issue === "string" ? f.issue.trim() : "")).filter(Boolean),
    history,
  };
}

/** The exercises they logged in the last 180 days, most sessions first: sessions and the last set (merged exercises as their survivor). */
export async function recentLifts(client: { id: string; workspaceId: string }, now = new Date(), limit = HISTORY_LINES): Promise<LoggedLift[]> {
  const sets = await prisma.setLog.findMany({
    where: { completed: true, exerciseId: { not: null }, workoutLog: { clientId: client.id, date: { gte: new Date(now.getTime() - HISTORY_DAYS * 86_400_000) } } },
    select: { exerciseId: true, workoutLogId: true, weight: true, reps: true, distanceM: true, setNumber: true, workoutLog: { select: { date: true } } },
  });
  if (sets.length === 0) return [];
  const rows = await prisma.exercise.findMany({ where: { id: { in: Array.from(new Set(sets.map((s) => s.exerciseId!))) } }, select: { id: true, name: true, workspaceId: true, mergedIntoId: true } });
  const live = new Map<string, { id: string; name: string } | null>();
  for (const r of rows) {
    const ex = r.mergedIntoId ? await liveExercise(r.id) : r;
    live.set(r.id, ex && !ex.mergedIntoId && (ex.workspaceId === null || ex.workspaceId === client.workspaceId) ? { id: ex.id, name: ex.name } : null);
  }
  const by = new Map<string, { name: string; logs: Set<string>; last: (typeof sets)[number] | null }>();
  for (const s of sets) {
    const ex = live.get(s.exerciseId!);
    if (!ex) continue;
    const e = by.get(ex.id) ?? { name: ex.name, logs: new Set<string>(), last: null };
    e.logs.add(s.workoutLogId);
    const t = s.workoutLog.date.getTime();
    // The last set: the newest session, its last set.
    if (!e.last || t > e.last.workoutLog.date.getTime() || (t === e.last.workoutLog.date.getTime() && s.setNumber > e.last.setNumber)) e.last = s;
    by.set(ex.id, e);
  }
  return Array.from(by.values())
    .sort((a, b) => b.logs.size - a.logs.size || (b.last?.workoutLog.date.getTime() ?? 0) - (a.last?.workoutLog.date.getTime() ?? 0))
    .slice(0, limit)
    .map((e) => ({ name: e.name, sessions: e.logs.size, last: e.last && { weight: e.last.weight, reps: e.last.reps, distanceM: e.last.distanceM } }));
}

/**
 * What "Describe it" opens with for this client: their goal and the coach's latest intake note, as intake's "Write one for
 * me" writes it (so a failed generation after intake finds its words again on the client's page). "" when neither exists.
 */
export async function draftPromptFor(client: { id: string; workspaceId: string }): Promise<string> {
  const [profile, note] = await Promise.all([
    prisma.clientProfile.findFirst({ where: { id: client.id, workspaceId: client.workspaceId }, select: { primaryGoal: true } }),
    prisma.intakeForm.findFirst({ where: { clientId: client.id, sourceType: INTAKE_NOTE_SOURCE }, orderBy: { createdAt: "desc" }, select: { parsedData: true } }),
  ]);
  const notes = (note?.parsedData as { notes?: unknown } | null)?.notes;
  return intakePrompt(goalLabel(profile?.primaryGoal), typeof notes === "string" ? notes : "");
}
