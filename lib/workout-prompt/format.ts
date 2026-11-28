/** How the confirmation sheet writes an exercise and a workout's length. Pure: no I/O. */
import type { ParsedExercise, ParsedSet, ParsedWorkout } from "./types";

const num = (n: number) => (Number.isInteger(n) ? String(n) : n.toFixed(1));
const reps = (s: ParsedSet, secs: boolean) => (s.reps == null ? "?" : secs ? `${num(s.reps)} sec` : num(s.reps));
const one = (s: ParsedSet, secs: boolean) => (s.weight != null && s.weight > 0 ? `${num(s.weight)}×${reps(s, secs)}` : reps(s, secs));

/**
 * The sets in a line: "4 × 8 · 135 lb" when every set is the same, otherwise each set in turn ("185×8, 190×6, 195×4").
 * A weight is in lb, bodyweight is just the reps, a hold is seconds, and a set with no reps said shows "?".
 */
export function setsLabel(e: ParsedExercise): string {
  const secs = e.unit === "secs";
  const sets = e.sets;
  if (sets.length === 0) return "";
  const first = sets[0];
  const same = sets.every((s) => s.weight === first.weight && s.reps === first.reps);
  if (same) {
    if (first.reps == null) return `${sets.length} ${sets.length === 1 ? "set" : "sets"}${first.weight ? ` · ${num(first.weight)} lb` : ""}`;
    const base = `${sets.length} × ${reps(first, secs)}`;
    return first.weight != null && first.weight > 0 ? `${base} · ${num(first.weight)} lb` : base;
  }
  return sets.map((s) => one(s, secs)).join(", ");
}

/** "5 exercises · ~45 min", "3 rounds · 4 exercises · ~25 min", "Cardio · 30 min" (the minutes only when known). */
export function summaryLine(w: ParsedWorkout): string {
  // What they said wins, as it is; an estimate has a ~.
  const said = w.durationMin != null && w.durationMin > 0;
  const mins = said ? w.durationMin : w.estMinutes;
  const approx = mins != null && mins > 0 ? `${said ? "" : "~"}${Math.round(mins)} min` : null;
  if (w.type === "cardio") return ["Cardio", approx].filter(Boolean).join(" · ");
  const n = w.exercises.length;
  return [w.type === "circuit" && w.rounds ? `${w.rounds} ${w.rounds === 1 ? "round" : "rounds"}` : null, `${n} ${n === 1 ? "exercise" : "exercises"}`, approx].filter(Boolean).join(" · ");
}
