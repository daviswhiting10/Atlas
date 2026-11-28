"use server";

/**
 * Start logging, from the "What did you do?" sheet: the confirmed workout saved as any off-plan session is
 * (saveQuickSession: exercises checked against this person's workspace, a new name made then, milestones,
 * Today/History/heatmap/Progress refreshed). The athlete's own training.
 */
import { z } from "zod";
import { saveQuickSession, type QuickSaveResult } from "@/lib/actions/quick-log";
import { quickSessionFrom } from "@/lib/workout-prompt/shape";
import type { ParsedWorkout } from "@/lib/workout-prompt/types";

const Day = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export async function logParsedWorkout(workout: ParsedWorkout, date: string): Promise<QuickSaveResult> {
  if (!Day.safeParse(date).success || !workout || typeof workout.title !== "string" || !Array.isArray(workout.exercises)) return { ok: false, error: "Something in that workout doesn't look right." };
  if (workout.exercises.some((e) => e.sets.some((s) => s.reps == null))) return { ok: false, error: "Add the reps, then Save." };
  return saveQuickSession(quickSessionFrom(workout, date));
}
