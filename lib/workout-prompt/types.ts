/** What "What did you do?" hands back: a workout the person checks before it is logged. Pure types (the route, the sheet). */
export type ParsedSet = {
  /** Pounds; null for bodyweight or none said. */
  weight: number | null;
  /** Reps (seconds when the exercise's unit is "secs"); null when none were said. */
  reps: number | null;
  /** "80 kg" when the weight was said in kilograms and converted. */
  from?: string;
};

export type ParsedExercise = {
  /** The exercise it matched for this person (their history, the workspace, the library); null: a new name, made when saved. */
  exerciseId: string | null;
  /** The matched name ("Barbell Bench Press"), or the name as said when it is new. */
  name: string;
  /** What was said ("bench"). */
  asWritten: string;
  unit: "reps" | "secs";
  sets: ParsedSet[];
};

/** A walk, run, ride or swim said alongside (or instead of) the lifts: saved on the session itself, never as an exercise. */
export type ParsedCardio = {
  /** As the cardio sheet saves it: a bike ride or a swim is OTHER, named by its label. */
  activity: "WALK" | "RUN" | "OTHER";
  /** "Walk", "Run", "Bike", "Swim", "Cardio". */
  label: string;
  /** Only when said. */
  minutes: number | null;
  /** Metres; only when said. */
  distanceM: number | null;
};

export type ParsedWorkout = {
  type: "strength" | "cardio" | "circuit";
  title: string;
  /** Given or estimated minutes, for the sheet. */
  estMinutes: number | null;
  /** Only when the person said how long. With cardio, the cardio's minutes (the session's one duration is the cardio's). */
  durationMin: number | null;
  /** Cardio beside lifts: the whole workout's minutes, only when said ("45 minutes: walked 20, then..."). Null otherwise. */
  totalMin?: number | null;
  /** What the person typed or said, as sent (the box adds it). Saved with the session it makes; never shown. */
  prompt?: string;
  /** A circuit's rounds ("3 rounds"). */
  rounds: number | null;
  /** Empty for cardio. */
  exercises: ParsedExercise[];
  /** The cardio, beside any lifts (one session holds both); null or missing when there was none. */
  cardio?: ParsedCardio | null;
  /** Some set has no reps: Start logging can't save it as is (it opens the logger to add them). */
  missingReps: boolean;
};

export type ParseResult = { ok: true; workout: ParsedWorkout } | { ok: false; error: string };
