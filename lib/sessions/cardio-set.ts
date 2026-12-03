/**
 * Cardio sets in the loggers: which exercises get cardio fields (time, distance and, on a machine, a level or incline),
 * what "Last time" shows for them, and where an exercise's note lives. Pure: no I/O.
 *
 * Where each value is stored (SetLog): time is `reps` in seconds (as every timed set), distance is `distanceM` in metres,
 * the machine's level, resistance or incline is `level`, and the athlete's note on the exercise is `note` on one of the
 * exercise's set rows for that session (see `noteCarrier`). None of distance, level or note is ever a weight: volume,
 * records, e1RM, "ever loaded" and the weight guard read `weight` and `reps` only, and an exercise's `mode` is never changed.
 */
import type { CardioInfo, CardioLast, LevelLabel } from "@/lib/athlete/cardio-fields";

/** Machines with a level, resistance or incline to set. Not a plank, a carry, a hang, a sled or a barbell row. */
const MACHINE =
  /\b(bikes?|biking|cycl(?:e|es|ing)|spin(?:ning)?|air ?dyne|airdyne|assault|treadmills?|rowers?|rowing|row ?ergs?|concept ?2|ski ?ergs?|skierg|ellipticals?|cross ?trainers?|arc ?trainers?|stair ?(?:master|mill|climbers?)|stairmaster|stairmill|steppers?|versa ?climbers?|versaclimber|jacob'?s ladder)\b/i;
/** Named like a machine but strength work: a bicycle crunch, a "bike" kick, a rowing-style lift with a bar or bells. */
const NOT_MACHINE = /\b(crunch\w*|kicks?|barbell|dumbbell|kettlebell|cable|bent[- ]over)\b/i;
const TREADMILL = /\btreadmills?\b/i;

/** Whether this name is a cardio machine (a bike, a treadmill, a rower, a ski erg, a stair climber...). */
export function isCardioMachine(name: string): boolean {
  return MACHINE.test(name) && !NOT_MACHINE.test(name);
}

/** Cardio away from a machine, by name: a run, a jog, a walk, a hike, a swim, a ride, intervals. */
const OUTDOOR_RUN = /\b(runs?|running|jog|jogging|sprints?|strides|fartlek)\b/i;
const OUTDOOR_WALK = /\b(walks?|walking|hikes?|hiking|ruck|rucking)\b/i;
const OUTDOOR_OTHER = /\b(swim|swimming|ride|cycling|intervals?|cardio|zone ?2)\b/i;
/** Named like cardio but strength or mobility work: a carry, a lunge, a crawl, a wall walk, a band walk, a sled. */
const NOT_OUTDOOR = /\b(farmer'?s?|suitcase|waiter'?s?|carry|carries|lunges?|crawl|wall|monster|duck|lateral|band|sled|plank|hold|hang|walk-?outs?|inchworm)\b/i;

/** The activity a name says (an outdoor run, walk or other cardio), or null when it is not named like outdoor cardio. */
export function outdoorActivity(name: string): "RUN" | "WALK" | "OTHER" | null {
  if (NOT_OUTDOOR.test(name)) return null;
  return OUTDOOR_RUN.test(name) ? "RUN" : OUTDOOR_WALK.test(name) ? "WALK" : OUTDOOR_OTHER.test(name) ? "OTHER" : null;
}

/**
 * Whether a plan exercise is cardio, and which fields it gets: the one rule the logger and the Plan's day icon both use.
 * The plan saying it is cardio (mode CARDIO) is authoritative; otherwise a timed exercise (unit "secs") named like a
 * machine or like outdoor cardio ("Easy Run", "Long Run", "Brisk Walk": the AI outline and the sheet importer write these
 * without a mode) is cardio too. A timed plank, carry, hang or farmer's walk is not.
 *   - a machine: time, distance and a level ("Incline" on a treadmill, "Level" on everything else)
 *   - cardio that is not a machine (an outdoor run or walk): time and distance, no level
 *   - anything else: null (the weight and reps row, as before)
 */
export function cardioInfo(o: { mode?: string | null; activity?: "RUN" | "WALK" | "OTHER" | null; unit: "reps" | "secs"; name: string }): CardioInfo | null {
  const machine = isCardioMachine(o.name);
  const outdoor = machine ? null : outdoorActivity(o.name);
  if (o.mode !== "CARDIO" && !(o.unit === "secs" && (machine || outdoor))) return null;
  const levelLabel: LevelLabel | null = machine ? (TREADMILL.test(o.name) ? "Incline" : "Level") : null;
  return { activity: o.mode === "CARDIO" ? (o.activity ?? "OTHER") : outdoor, machine, levelLabel };
}

/** A cardio exercise keeps no weight: no weight field, and the weight guard never asks. Anything else as it was. */
export function weightFields(cardio: CardioInfo | null, o: { loaded: boolean; needsWeight: boolean }): { loaded: boolean; needsWeight: boolean } {
  return cardio ? { loaded: false, needsWeight: false } : o;
}

/** Level, incline or resistance as stored: 0 to 100, one decimal. Null for anything else. */
export function cleanLevel(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v) || v < 0 || v > 100) return null;
  return Math.round(v * 10) / 10;
}

/** Distance as stored: whole metres, up to 500 km. Null for none or anything else. */
export function cleanDistance(v: number | null | undefined): number | null {
  if (v == null || !Number.isFinite(v) || v <= 0 || v > 500_000) return null;
  return Math.round(v);
}

/** A note as stored: trimmed, at most 500 characters; empty is none. */
export const MAX_EXERCISE_NOTE = 500;
export function cleanNote(v: string | null | undefined): string | null {
  const t = (v ?? "").trim().slice(0, MAX_EXERCISE_NOTE);
  return t === "" ? null : t;
}

type NoteRow = { setNumber: number; note: string | null };

/**
 * One note per exercise per session, kept on one of that exercise's set rows: the lowest-numbered row that already has a
 * note, else the lowest-numbered row. Null when the exercise has no row in the session yet (the note waits on the phone).
 */
export function noteCarrier<T extends NoteRow>(rows: T[]): T | null {
  const sorted = [...rows].sort((a, b) => a.setNumber - b.setNumber);
  return sorted.find((r) => r.note != null && r.note.trim() !== "") ?? sorted[0] ?? null;
}

/** The exercise's note in a session (what `noteCarrier` holds), or null. */
export function noteOf(rows: NoteRow[]): string | null {
  const c = noteCarrier(rows);
  return c?.note?.trim() ? c.note.trim() : null;
}

/** The set a note typed on the phone goes with: the lowest-numbered set already saved or ticked. Null when none is (it waits). */
export function noteSetFor<T extends { setNumber: number; done: boolean; setLogId: string | null }>(sets: T[]): number | null {
  const saved = sets.filter((s) => s.done || s.setLogId).sort((a, b) => a.setNumber - b.setNumber);
  return saved[0]?.setNumber ?? null;
}

type LastRow = { setNumber: number; reps: number | null; distanceM?: number | null; level?: number | null; note: string | null; completed: boolean };

/**
 * "Last time" for one exercise from one earlier session's rows: the first completed set's time, distance and level (cardio),
 * and the session's note on the exercise. `cardio` false (strength): the note only. Null when there is nothing to show.
 */
export function lastFrom(rows: LastRow[], cardio: boolean): CardioLast {
  const done = [...rows].filter((r) => r.completed).sort((a, b) => a.setNumber - b.setNumber)[0];
  const note = noteOf(rows);
  const v = cardio && done ? { seconds: done.reps ?? null, distanceM: done.distanceM ?? null, level: done.level ?? null } : { seconds: null, distanceM: null, level: null };
  if (v.seconds == null && v.distanceM == null && v.level == null && note == null) return null;
  return { ...v, note };
}

/**
 * The most recent finished session that had this exercise, from its rows newest session first. Rows from a session not
 * finished are skipped (an abandoned or in-progress one is not "last time").
 */
export function lastFinished<T extends { workoutLogId: string; finished: boolean; date: Date }>(rows: T[]): T[] {
  const finished = rows.filter((r) => r.finished);
  if (finished.length === 0) return [];
  const newest = finished.reduce((a, b) => (b.date.getTime() > a.date.getTime() ? b : a));
  return finished.filter((r) => r.workoutLogId === newest.workoutLogId);
}
