/** "What did you do?": the AI's instructions, its reply checked into a workout, and what Start logging saves. Pure: no I/O. */
import { z } from "zod";
import { poundsFrom } from "@/lib/mcp/schemas";
import { QUICK_LIMITS } from "@/lib/sessions/quick-log";
import type { ParsedExercise, ParsedWorkout } from "./types";

export const PROMPT_MAX = 1000;

export const SYSTEM = `You turn a person's description of a workout they just did into JSON. Reply with the JSON only, no prose, no code fence.

Shape:
{"type":"strength"|"cardio"|"circuit","title":string,"durationMin":number|null,"estMinutes":number|null,"rounds":number|null,
 "exercises":[{"name":string,"unit":"reps"|"secs","sets":[{"weight":number|null,"weightUnit":"lb"|"kg","reps":number|null}]}]}

Rules:
- Never invent a number. Reps or weight not said are null. durationMin only when they said how long.
- "3x12" or "3 sets of 12" is 3 sets of 12 reps. "185x8 190x6 195x4" is three sets: 185 lb for 8, 190 for 6, 195 for 4. "3x12 at 50" puts 50 on each set.
- Weights are pounds unless they say kg/kilos; then weightUnit "kg". Bodyweight moves (push-ups, burpees, pull-ups) have weight null.
- A hold or carry in seconds or minutes ("plank 3x45s"): unit "secs", reps are seconds.
- "N rounds of A, B and C" is type "circuit", rounds N, each exercise with N sets.
- A ride, run, walk, swim, row or class with no sets is type "cardio" with exercises [] and a short title ("Bike ride", "Run").
- Name exercises as said, written out plainly ("bench", "skullcrushers", "kettlebell swings"); don't add equipment they didn't say.
- title: 2–4 words ("Bench and arms", "Circuit", "Bike ride").
- estMinutes: durationMin if given, else a sensible estimate of how long it took (about 2.5 minutes per working set for lifting; a circuit round about 4 minutes), or null for cardio with no time.
- If it isn't a workout at all, reply {"error":"..."} with one short sentence.`;

const Num = z.number().finite().nullable().catch(null);
const AiSet = z.object({ weight: z.union([z.number(), z.string()]).nullable().catch(null), weightUnit: z.enum(["lb", "kg"]).catch("lb"), reps: Num });
const AiWorkout = z.object({
  type: z.enum(["strength", "cardio", "circuit"]).catch("strength"),
  title: z.string().trim().min(1).max(QUICK_LIMITS.title).catch("Workout"),
  durationMin: Num,
  estMinutes: Num,
  rounds: Num,
  exercises: z
    .array(z.object({ name: z.string().trim().min(1).max(QUICK_LIMITS.name), unit: z.enum(["reps", "secs"]).catch("reps"), sets: z.array(AiSet).max(QUICK_LIMITS.sets) }))
    .max(QUICK_LIMITS.exercises)
    .catch([]),
});

/** The model's reply as JSON (a stray code fence or text around it allowed). */
export function readReply(text: string): unknown {
  const s = text.replace(/^```(?:json)?\s*|\s*```$/g, "").trim();
  const start = s.indexOf("{");
  const end = s.lastIndexOf("}");
  if (start < 0 || end < start) return null;
  try {
    return JSON.parse(s.slice(start, end + 1));
  } catch {
    return null;
  }
}

const whole = (n: number | null, max: number) => (n == null || n <= 0 ? null : Math.min(max, Math.round(n)));

/** The AI's reading, checked and in pounds, before any exercise is matched. Pure. */
export function shapeWorkout(raw: unknown): { ok: true; workout: Omit<ParsedWorkout, "exercises"> & { exercises: Array<Omit<ParsedExercise, "exerciseId" | "name">> } } | { ok: false; error: string } {
  if (raw && typeof raw === "object" && "error" in raw && typeof (raw as { error: unknown }).error === "string") return { ok: false, error: (raw as { error: string }).error };
  const parsed = AiWorkout.safeParse(raw);
  if (!parsed.success) return { ok: false, error: "That couldn't be read as a workout. Try saying the exercises and sets." };
  const w = parsed.data;
  const exercises: Array<Omit<ParsedExercise, "exerciseId" | "name">> = [];
  for (const e of w.exercises) {
    const sets = e.sets.map((s) => {
      const lb = poundsFrom(s.weight, s.weightUnit, QUICK_LIMITS.weight);
      if ("error" in lb) return { weight: null, reps: whole(s.reps, QUICK_LIMITS.reps) };
      return { weight: lb.lb === 0 ? null : lb.lb, reps: whole(s.reps, QUICK_LIMITS.reps), ...(lb.from && { from: lb.from }) };
    });
    // An exercise said with no sets ("and some curls") is one set, reps to fill in.
    exercises.push({ asWritten: e.name, unit: e.unit, sets: sets.length > 0 ? sets : [{ weight: null, reps: null }] });
  }
  const type = exercises.length === 0 ? "cardio" : w.type === "cardio" ? "strength" : w.type;
  const durationMin = whole(w.durationMin, QUICK_LIMITS.duration);
  if (exercises.length === 0 && durationMin == null) return { ok: false, error: "How long was it? Say the minutes (\"45-minute bike ride\")." };
  return {
    ok: true,
    workout: {
      type,
      title: w.title,
      durationMin,
      estMinutes: durationMin ?? whole(w.estMinutes, QUICK_LIMITS.duration),
      rounds: type === "circuit" ? whole(w.rounds, 100) : null,
      exercises,
      missingReps: exercises.some((e) => e.sets.some((s) => s.reps == null)),
    },
  };
}

/** The session saveQuickSession takes, from a confirmed workout: cardio keeps its minutes, lifting only minutes said. */
export function quickSessionFrom(w: ParsedWorkout, date: string) {
  const durationMin = w.durationMin ?? (w.type === "cardio" ? w.estMinutes : null);
  return {
    date,
    title: w.title.slice(0, QUICK_LIMITS.title),
    durationMin: durationMin && durationMin > 0 ? Math.min(QUICK_LIMITS.duration, Math.round(durationMin)) : null,
    exercises: w.exercises.map((e) => ({ exerciseId: e.exerciseId || null, name: e.name, sets: e.sets.map((s) => ({ weight: s.weight, reps: s.reps, band: null })) })),
  };
}
