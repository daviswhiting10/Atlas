/**
 * How long a session was, as shown, and the cardio row of one with cardio beside its lifts (a walk, then lifts: one session).
 * durationMin is then the cardio's minutes and totalMin the whole length, when it was said or entered. Pure: no I/O.
 */
import { cardioLabel } from "@/lib/workout-prompt/format";

type Activity = "WALK" | "RUN" | "OTHER";
const NAME: Record<Activity, string> = { WALK: "Walk", RUN: "Run", OTHER: "Cardio" };

/** The session's length: the whole length when it was kept (totalMin), else durationMin as before. */
export function sessionMinutes(s: { durationMin: number | null; totalMin?: number | null }): number | null {
  return s.totalMin ?? s.durationMin;
}

/** "Walk" · "20 min · 2 mi" for a session with cardio beside its lifts; null for any other (its length already says it). */
export function cardioRow(s: { activity?: Activity | null; durationMin: number | null; distanceM?: number | null }, liftSets: number): { name: string; sets: string } | null {
  if (!s.activity || liftSets === 0) return null;
  return { name: NAME[s.activity], sets: cardioLabel({ activity: s.activity, label: "", minutes: s.durationMin, distanceM: s.distanceM ?? null }) };
}
