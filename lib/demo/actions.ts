/**
 * Stand-ins for the logger's saves on /demo: same shapes as lib/actions/athlete, kept in lib/demo/store (memory, this
 * tab). Nothing is written anywhere and nothing is read from the server. Changing the plan isn't part of the demo.
 */
import type { LoggerActions } from "@/components/athlete/WorkoutLogger";
import { demoStore } from "./store";

const NOT_IN_DEMO = { ok: false as const, error: "Changing the plan isn't part of the demo." };

/** When each demo workout's first set was saved (its start, as a real session's is), for the logger's clock. This tab only. */
const startedAt = new Map<string, string>();

export const demoActions: LoggerActions = {
  async saveSet(raw) {
    demoStore.setSet(raw.assignedWorkoutId, raw.aweId, raw.setNumber, { weight: raw.weight ?? null, reps: raw.reps ?? null, done: raw.done });
    if (!startedAt.has(raw.assignedWorkoutId)) startedAt.set(raw.assignedWorkoutId, new Date().toISOString());
    return { workoutLogId: `demo-log-${raw.assignedWorkoutId}`, setLogId: raw.setLogId ?? `demo-set-${raw.aweId}-${raw.setNumber}`, startedAt: startedAt.get(raw.assignedWorkoutId)! };
  },
  async finishWorkout(raw) {
    demoStore.finish(raw.assignedWorkoutId);
  },
  async planAddExercise() {
    return NOT_IN_DEMO;
  },
  async planRemoveExercise() {
    return NOT_IN_DEMO;
  },
  async planSetTargets() {
    return NOT_IN_DEMO;
  },
  async planSwapExercise() {
    return NOT_IN_DEMO;
  },
  async saveNote() {
    // The demo keeps nothing: the note is accepted for this screen only.
    return { ok: true as const };
  },
} as LoggerActions;
