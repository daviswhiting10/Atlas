/**
 * Quick log: a workout done outside any plan, logged after the fact in one
 * save. These are the rules the screen and the save action share.
 *
 * Pure: no I/O.
 */

import { z } from "zod";
import { durationLabel } from "./duration";

export const QUICK_LIMITS = {
  exercises: 30,
  sets: 20,
  title: 80,
  notes: 2000,
  name: 120,
  duration: 600,
  weight: 2000,
  reps: 1000,
  /** The words a session was logged from ("What did you do?"): kept up to this, cut beyond. */
  promptText: 2000,
} as const;
export const BANDS = [
  "yellow",
  "red",
  "green",
  "blue",
  "black",
  "purple",
] as const;

const num = (max: number) => z.number().finite().min(0).max(max).nullable();

export const QuickSessionInput = z
  .object({
    /** For a coach; an athlete's own client comes from their sign-in. */
    clientId: z.string().min(1).max(64).optional(),
    /** Editing an off-plan session already saved. */
    sessionId: z.string().min(1).max(64).optional(),
    date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    title: z.string().trim().max(QUICK_LIMITS.title).optional(),
    notes: z.string().trim().max(QUICK_LIMITS.notes).optional(),
    durationMin: z
      .number()
      .int()
      .min(1)
      .max(QUICK_LIMITS.duration)
      .nullable()
      .optional(),
    /** Cardio done in this session (a walk beside the lifts, or the whole of it): its kind and, if said, how far in metres. Left out: unchanged on an edit. */
    activity: z.enum(["RUN", "WALK", "OTHER"]).nullable().optional(),
    distanceM: z.number().finite().min(0).max(1_000_000).nullable().optional(),
    /** The whole session's minutes when durationMin is only the cardio beside the lifts. Left out: unchanged on an edit. */
    totalMin: z.number().int().min(1).max(QUICK_LIMITS.duration).nullable().optional(),
    /** The words a new session was logged from (the prompt box). Kept only on a new session; an edit never changes it. */
    promptText: z.string().max(20_000).optional(),
    exercises: z
      .array(
        z.object({
          /** A library exercise; null for a name typed as is (step 4 matches these). */
          exerciseId: z.string().min(1).max(64).nullable(),
          name: z.string().trim().min(1).max(QUICK_LIMITS.name),
          sets: z
            .array(
              z.object({
                weight: num(QUICK_LIMITS.weight),
                reps: num(QUICK_LIMITS.reps),
                band: z.enum(BANDS).nullable(),
              }),
            )
            .max(QUICK_LIMITS.sets),
        }),
      )
      .max(QUICK_LIMITS.exercises),
  })
  // A workout with no sets (a walk, a class) needs a name and a time instead.
  .refine(
    (s) =>
      s.exercises.length > 0 ||
      (s.durationMin != null && Boolean(s.title?.trim())),
    { message: "Add an exercise, or a name and a time." },
  );
export type QuickSessionInput = z.infer<typeof QuickSessionInput>;

export type QuickSet = {
  weight: number | null;
  reps: number | null;
  band: (typeof BANDS)[number] | null;
};

/**
 * What gets saved: a set counts once it has reps (or seconds); weight is
 * optional (bodyweight, bands). Exercises left with no sets are dropped.
 */
export function cleanSession(input: QuickSessionInput) {
  const exercises = input.exercises
    .map((e) => ({
      exerciseId: e.exerciseId,
      name: e.name.replace(/\s+/g, " ").trim(),
      sets: e.sets
        .filter((s) => s.reps != null && s.reps > 0)
        .map((s) => ({
          weight: s.weight != null && s.weight > 0 ? round(s.weight, 2) : null,
          reps: Math.round(s.reps as number),
          band: s.band,
        })),
    }))
    .filter((e) => e.sets.length > 0);
  return {
    exercises,
    totalSets: exercises.reduce((n, e) => n + e.sets.length, 0),
    title: input.title?.trim() || null,
    notes: input.notes?.trim() || null,
    durationMin: input.durationMin ?? null,
    // Only when sent: an edit that doesn't send them keeps what the session has.
    ...(input.activity !== undefined && { activity: input.activity, distanceM: input.activity && input.distanceM ? Math.round(input.distanceM) : null }),
    ...(input.totalMin !== undefined && { totalMin: input.totalMin }),
    promptText: input.promptText?.trim().slice(0, QUICK_LIMITS.promptText) || null,
  };
}

const round = (n: number, places: number) =>
  Math.round(n * 10 ** places) / 10 ** places;

// ── Search ────────────────────────────────────────────────────────────────────

const SHORT: Record<string, string> = {
  db: "dumbbell",
  dbs: "dumbbell",
  bb: "barbell",
  kb: "kettlebell",
  kbs: "kettlebell",
  sl: "single leg",
  rdl: "romanian deadlift",
  ohp: "overhead press",
  bw: "bodyweight",
};

/** What the user typed, as words to find: "db ro" → ["dumbbell", "ro"]. */
export function searchTokens(q: string): string[] {
  return q
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/[\s-]+/)
    .filter(Boolean)
    .flatMap((w) => (SHORT[w] ?? w).split(" "));
}

/** Every word appears in the name ("db ro" finds Dumbbell Row and Dumbbell Romanian Deadlift). */
export function matchesTokens(name: string, tokens: string[]): boolean {
  if (tokens.length === 0) return false;
  const n = name.toLowerCase();
  return tokens.every((t) => n.includes(t));
}

// ── Last time ─────────────────────────────────────────────────────────────────

export type LastTime = {
  date: string;
  unit: "reps" | "secs";
  sets: QuickSet[];
};

/** "3 × 10 @ 45 lb", "10, 8, 6 @ 45 lb", "3 × 45 s", "3 × 12 · blue band". */
export function describeLast(last: LastTime): string {
  return describeSets(last.sets.filter((s) => s.reps != null), last.unit);
}

/**
 * One line for an exercise being logged: its sets with reps, in the same words
 * as "last time" ("3 × 10 @ 135 lb"). Empty when no set has reps yet.
 */
export function describeLogged(sets: QuickSet[], unit: "reps" | "secs"): string {
  return describeSets(sets.filter((s) => s.reps != null && s.reps > 0), unit);
}

function describeSets(sets: QuickSet[], unitKind: "reps" | "secs"): string {
  if (sets.length === 0) return "";
  const timed = unitKind === "secs";
  const show = (r: number | null) => (timed && r != null ? durationLabel(r) : String(r));
  const reps = sets.map((s) => s.reps);
  const sameReps = reps.every((r) => r === reps[0]);
  const count = sameReps
    ? `${sets.length} × ${show(reps[0])}`
    : timed ? reps.map(show).join(", ") : reps.join(", ");
  const weights = Array.from(
    new Set(sets.map((s) => s.weight).filter((w): w is number => w != null)),
  );
  const bands = Array.from(new Set(sets.map((s) => s.band).filter(Boolean)));
  if (weights.length > 0)
    return `${count} @ ${weights.length === 1 ? weights[0] : `${Math.min(...weights)}–${Math.max(...weights)}`} lb`;
  if (bands.length > 0) return `${count} · ${bands.join("/")} band`;
  return count;
}

/** The rows a new exercise starts with: last time's sets, or 3 empty ones. */
export function prefillSets(last: LastTime | null): QuickSet[] {
  const sets = last?.sets.filter((s) => s.reps != null) ?? [];
  if (sets.length === 0)
    return [0, 1, 2].map(() => ({ weight: null, reps: null, band: null }));
  return sets
    .slice(0, QUICK_LIMITS.sets)
    .map((s) => ({ weight: s.weight, reps: s.reps, band: s.band }));
}
