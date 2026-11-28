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

export type ParsedWorkout = {
  type: "strength" | "cardio" | "circuit";
  title: string;
  /** Given or estimated minutes, for the sheet. */
  estMinutes: number | null;
  /** Only when the person said how long. */
  durationMin: number | null;
  /** A circuit's rounds ("3 rounds"). */
  rounds: number | null;
  /** Empty for cardio. */
  exercises: ParsedExercise[];
  /** Some set has no reps: Start logging can't save it as is (it opens the logger to add them). */
  missingReps: boolean;
};

export type ParseResult = { ok: true; workout: ParsedWorkout } | { ok: false; error: string };
