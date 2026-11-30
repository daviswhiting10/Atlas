/** How the confirmation sheet writes an exercise and a workout's length. Pure: no I/O. */
import { fromMetres } from "@/lib/cardio";
import type { ParsedCardio, ParsedExercise, ParsedSet, ParsedWorkout } from "./types";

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

/** The cardio's row: "Walk · 20 min", "Run · 30 min · 2 mi" (minutes and distance only when said). */
export function cardioLabel(c: ParsedCardio): string {
  const mi = c.distanceM ? Math.round(fromMetres(c.distanceM, "mi") * 10) / 10 : null;
  return [c.label, c.minutes ? `${c.minutes} min` : null, mi ? `${num(mi)} mi` : null].filter(Boolean).join(" · ");
}

/**
 * "5 exercises · ~45 min", "3 rounds · 4 exercises · ~25 min", "Run · 30 min · 2 mi", and with cardio beside the lifts
 * "Walk + 1 exercise · ~25 min" (the minutes only when known).
 */
export function summaryLine(w: ParsedWorkout): string {
  const n = w.exercises.length;
  const mixed = w.cardio != null && n > 0;
  // What they said wins, as it is; an estimate has a ~. Mixed, durationMin is the cardio's alone: the length is totalMin when
  // said, else estMinutes.
  const said = mixed ? (w.totalMin ?? 0) > 0 : w.durationMin != null && w.durationMin > 0;
  const mins = said ? (mixed ? w.totalMin! : w.durationMin) : w.estMinutes;
  const approx = mins != null && mins > 0 ? `${said ? "" : "~"}${Math.round(mins)} min` : null;
  if (w.type === "cardio") return w.cardio ? cardioLabel({ ...w.cardio, minutes: w.cardio.minutes ?? w.durationMin }) : ["Cardio", approx].filter(Boolean).join(" · ");
  const lifts = `${n} ${n === 1 ? "exercise" : "exercises"}`;
  return [w.type === "circuit" && w.rounds ? `${w.rounds} ${w.rounds === 1 ? "round" : "rounds"}` : null, mixed ? `${w.cardio!.label} + ${lifts}` : lifts, approx].filter(Boolean).join(" · ");
}
