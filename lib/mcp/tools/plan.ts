/**
 * Editing the client's own plan — the same functions the Plan screen, the
 * workout logger and the coach's editor call (lib/plan/edit.ts).
 *
 * Open to athletes as well as coaches: an athlete edits their own plan, a
 * coach edits any client's plan in their workspace. Scoping is the pipeline's
 * job (lib/mcp/tool.ts) and then edit.ts puts the client and workspace in
 * every query, so a workout or exercise id from anyone else's plan is
 * "not found".
 */

import { z } from "zod";
import { CATALOG_BY_SLUG } from "@/lib/plan/catalog";
import {
  LIMITS,
  PlanEditError,
  WEEKDAYS,
  addExercise,
  addWorkout,
  addWorkoutOnWeekday,
  removeExercise,
  removeWorkout,
  setLighterWeeks,
  setPlanNote,
  setTargets,
  setWorkoutNote,
  swapExercise,
  type Changed,
  type PlanScope,
} from "@/lib/plan/edit";
import { localDay } from "@/lib/athlete/sessions";
import { zoneFor } from "../data";
import { ALL_ROLES } from "../auth";
import { invalid, notFound, type ScopedClient } from "../context";
import { ClientIdArg, Id, TimeZoneArg } from "../schemas";
import { clientTool } from "../tool";

const scopeOf = (client: ScopedClient): PlanScope => ({ clientId: client.id, workspaceId: client.workspaceId });

/** Turn the editor's refusals into the pipeline's: 404 for anything out of scope, 400 for bad input. */
async function run<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (err instanceof PlanEditError) throw err.kind === "not_found" ? notFound() : invalid(err.message);
    throw err;
  }
}

// Tool inputs must be plain objects (the SDK advertises their JSON Schema), so
// these are shapes spread into each input rather than composed schemas.
const exerciseRef = {
  exerciseId: Id.optional().describe("An exercise id from search_exercises."),
  slug: z.string().max(80).optional().describe("Or one of Atlas's own exercise slugs."),
};

/** One of the two ways to name an exercise, checked before anything is written. */
function exerciseOf(args: { exerciseId?: string; slug?: string }) {
  if (args.exerciseId) return { exerciseId: args.exerciseId };
  if (args.slug && CATALOG_BY_SLUG[args.slug]) return { slug: args.slug };
  throw invalid("Give an exerciseId (from search_exercises) or a known slug.");
}

// Training values proposed by an AI client are coerced into range, not rejected (as in SetSchema).
const targets = {
  sets: z.number().int().min(1).max(LIMITS.sets).optional().catch(undefined),
  repMin: z.number().int().min(1).max(LIMITS.seconds).optional().catch(undefined).describe("Reps, or for a timed exercise the time in SECONDS (900 = 15 min). A timed set can be up to 240 min (14400 s); other sets up to 100 reps."),
  repMax: z.number().int().min(1).max(LIMITS.seconds).optional().catch(undefined).describe("Top of the range: reps, or seconds for a timed exercise (up to 14400 s = 240 min)."),
  weightLb: z.number().min(0).max(LIMITS.weight).nullable().optional().catch(undefined).describe("Target weight. null clears it so Atlas works it out from the last session."),
};

/** How far an edit reaches: every remaining week (the default), or this one workout / week only. */
const reach = {
  scope: z.enum(["remaining", "this_week"]).default("remaining").describe("remaining (default): this workout and the same one in every later week not yet done. this_week: only this one."),
};

const DAY_NAME = (d: string) => new Date(`${d}T12:00:00Z`).toLocaleDateString("en-US", { month: "short", day: "numeric", timeZone: "UTC" });
const weekSpan = (weeks: number[]) => (weeks.length === 0 ? "no weeks" : weeks.length === 1 ? `week ${weeks[0]}` : `weeks ${weeks[0]}–${weeks[weeks.length - 1]}`);

/** What a per-exercise edit changed, said plainly so the AI repeats it. */
function changedReport(verb: string, c: Changed, scope: "remaining" | "this_week") {
  const skipped = c.skipped ? ` ${c.skipped} later workout${c.skipped === 1 ? "" : "s"} already had that exercise and kept theirs.` : "";
  const summary =
    c.workouts === 0
      ? `Nothing changed: no workout of it is left that isn't finished or started.${skipped}`
      : `${verb[0].toUpperCase()}${verb.slice(1)} in ${c.workouts} workout${c.workouts === 1 ? "" : "s"}, ${weekSpan(c.weeks)}${scope === "remaining" ? " (every remaining week)" : " (this week only)"}.${skipped}`;
  return { scope, workoutsChanged: c.workouts, weeksChanged: c.weeks.length, weeks: c.weeks, ...(c.skipped && { skipped: c.skipped }), summary };
}

const fromTargets = (t: { sets?: number; repMin?: number; repMax?: number; weightLb?: number | null }) => ({ sets: t.sets, repMin: t.repMin, repMax: t.repMax, ...(t.weightLb !== undefined && { weight: t.weightLb }) });

export const addPlanWorkout = clientTool({
  name: "add_plan_workout",
  title: "Add a workout to the plan",
  description:
    "Add a workout to the client's active plan on a weekday (monday…sunday): that day in every remaining week (default), or this week only. Without a weekday, `week` puts it on that week's first free day. Starts empty, or as a copy of another workout in the plan.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({
    clientId: ClientIdArg,
    weekday: z.enum(WEEKDAYS).optional().describe("The day of the week it goes on, e.g. friday."),
    week: z.number().int().min(1).max(52).optional().describe("With weekday: the first plan week (default: this week). Without: the week to add it to."),
    name: z.string().trim().min(1).max(LIMITS.name),
    copyFromWorkoutId: Id.optional().describe("An assignedWorkoutId from get_active_program to copy."),
    ...reach,
    timezone: TimeZoneArg,
  }),
  async handler({ client }, args) {
    if (!args.weekday) {
      if (args.week == null) throw invalid("Give a weekday (monday…sunday), or a week.");
      const { workoutId } = await run(() => addWorkout(scopeOf(client), { week: args.week!, name: args.name, copyFromWorkoutId: args.copyFromWorkoutId }));
      return { assignedWorkoutId: workoutId, week: args.week, name: args.name };
    }
    const today = localDay(new Date(), await zoneFor(client, args.timezone));
    const weekday = args.weekday;
    const { workouts, skippedFull } = await run(() => addWorkoutOnWeekday(scopeOf(client), { name: args.name, weekday, reach: args.scope, today, week: args.week, copyFromWorkoutId: args.copyFromWorkoutId }));
    const day = `${weekday[0].toUpperCase()}${weekday.slice(1)}s`;
    const shown = workouts.slice(0, 6).map((w) => DAY_NAME(w.day)).join(", ") + (workouts.length > 6 ? ", …" : "");
    const full = skippedFull ? ` ${skippedFull} full week${skippedFull === 1 ? " was" : "s were"} skipped.` : "";
    return {
      name: args.name,
      weekday,
      scope: args.scope,
      workoutsAdded: workouts.length,
      added: workouts.map((w) => ({ assignedWorkoutId: w.workoutId, date: w.day, week: w.week })),
      summary: `Added ${args.name} on ${day}: ${shown} (${workouts.length} workout${workouts.length === 1 ? "" : "s"}, ${weekSpan(Array.from(new Set(workouts.map((w) => w.week))))}).${full}`,
    };
  },
});

export const removePlanWorkout = clientTool({
  name: "remove_plan_workout",
  title: "Remove a workout from the plan",
  description: "Take a workout out of the client's plan. Anything already logged in it is kept in their history and charts.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({ clientId: ClientIdArg, assignedWorkoutId: Id }),
  async handler({ client }, args) {
    await run(() => removeWorkout(scopeOf(client), args.assignedWorkoutId));
    return { removed: args.assignedWorkoutId };
  },
});

export const addPlanExercise = clientTool({
  name: "add_plan_exercise",
  title: "Add an exercise to a workout",
  description: "Add an exercise to one workout in the client's plan, with optional targets.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({ clientId: ClientIdArg, assignedWorkoutId: Id, ...exerciseRef, ...targets }),
  async handler({ client }, args) {
    const { aweId } = await run(() => addExercise(scopeOf(client), { workoutId: args.assignedWorkoutId, ...exerciseOf(args), ...fromTargets(args) }));
    return { planExerciseId: aweId, assignedWorkoutId: args.assignedWorkoutId };
  },
});

export const removePlanExercise = clientTool({
  name: "remove_plan_exercise",
  title: "Remove an exercise from a workout",
  description: "Remove an exercise from a workout in the client's plan, and from the same workout in every remaining week (or this week only). Sets already logged for it stay in the history.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({ clientId: ClientIdArg, planExerciseId: Id, ...reach }),
  async handler({ client }, args) {
    const c = await run(() => removeExercise(scopeOf(client), args.planExerciseId, args.scope));
    return { removed: args.planExerciseId, ...changedReport("removed it", c, args.scope) };
  },
});

export const swapPlanExercise = clientTool({
  name: "swap_plan_exercise",
  title: "Swap an exercise",
  description: "Replace an exercise with another in a workout and in the same workout in every remaining week (or this week only). The set count and rep range carry over; the target weight resets. Sets already logged stay with the exercise they were done on.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({ clientId: ClientIdArg, planExerciseId: Id, ...exerciseRef, ...reach }),
  async handler({ client }, args) {
    const c = await run(() => swapExercise(scopeOf(client), { aweId: args.planExerciseId, ...exerciseOf(args) }, args.scope));
    return { planExerciseId: args.planExerciseId, swapped: c.workouts > 0, ...changedReport("swapped it", c, args.scope) };
  },
});

export const setPlanExerciseTargets = clientTool({
  name: "set_plan_exercise_targets",
  title: "Set an exercise's targets",
  description: "Change the sets, rep range or target weight of an exercise in a workout and in the same workout in every remaining week (or this week only). Logged sets still drive the next session's suggestion.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({ clientId: ClientIdArg, planExerciseId: Id, ...targets, ...reach }),
  async handler({ client }, args) {
    const c = await run(() => setTargets(scopeOf(client), { aweId: args.planExerciseId, ...fromTargets(args) }, args.scope));
    return { planExerciseId: args.planExerciseId, updated: c.workouts > 0, ...changedReport("changed it", c, args.scope) };
  },
});

export const setPlanNotes = clientTool({
  name: "set_plan_note",
  title: "Write a note on the plan or a workout",
  description: "Write (or clear, with an empty string) the note on the client's whole plan, or on one workout when assignedWorkoutId is given. Notes show every time the plan is opened.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({
    clientId: ClientIdArg,
    assignedWorkoutId: Id.optional().describe("Leave out to write the note on the plan as a whole."),
    text: z.string().max(LIMITS.note),
  }),
  async handler({ client }, args) {
    const scope = scopeOf(client);
    await run(() => (args.assignedWorkoutId ? setWorkoutNote(scope, args.assignedWorkoutId, args.text) : setPlanNote(scope, args.text)));
    return { on: args.assignedWorkoutId ?? "plan", cleared: args.text.trim() === "" };
  },
});

export const setPlanLighterWeeks = clientTool({
  name: "set_plan_lighter_weeks",
  title: "Turn the plan's lighter weeks on or off",
  description:
    "Lighter weeks: the last week of every 4-week block, the athlete keeps the weights and stops each set a couple of reps short, and those sessions don't count toward records or plateaus. Generated plans have them on; hand-built plans have them off. Nothing in the plan is rewritten, so this can be switched back.",
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({
    clientId: ClientIdArg,
    on: z.boolean(),
  }),
  async handler({ client }, args) {
    await run(() => setLighterWeeks(scopeOf(client), args.on));
    return { lighterWeeks: args.on };
  },
});

/**
 * Every plan edit through one tool. Each action is handed to the matching
 * single-purpose definition above, which validates its own arguments, so
 * the rules for each edit live in one place.
 */
const EDITS = {
  add_workout: addPlanWorkout,
  remove_workout: removePlanWorkout,
  add_exercise: addPlanExercise,
  remove_exercise: removePlanExercise,
  swap_exercise: swapPlanExercise,
  set_targets: setPlanExerciseTargets,
  set_note: setPlanNotes,
  set_lighter_weeks: setPlanLighterWeeks,
} as const;

export const editPlan = clientTool({
  name: "edit_plan",
  title: "Edit the plan",
  description: [
    "Change the client's active plan. Pick an action and give the fields it needs (ids come from get_active_program):",
    "add_workout: name, weekday (monday…sunday), optional copyFromWorkoutId. It goes on that weekday in every remaining week (scope this_week: this week only); the result lists the dates. Without a weekday, week puts it on that week's first free day.",
    "remove_workout: assignedWorkoutId. Anything already logged in it stays in the history.",
    "add_exercise: assignedWorkoutId, exerciseId or slug, optional sets / repMin / repMax / weightLb.",
    "remove_exercise: planExerciseId.",
    "swap_exercise: planExerciseId, exerciseId or slug. Sets and reps carry over; the target weight resets.",
    "set_targets: planExerciseId, any of sets / repMin / repMax / weightLb.",
    "remove_exercise, swap_exercise and set_targets change that workout AND the same workout in every remaining week (finished and started workouts are never changed); pass scope: this_week for this one only. The result says how many workouts and weeks changed: tell the person.",
    "set_note: text (empty clears it), optional assignedWorkoutId to note one workout instead of the whole plan.",
    "set_lighter_weeks: on (true or false). Lighter weeks are the last week of every 4-week block.",
  ].join("\n"),
  permission: "write",
  roles: ALL_ROLES,
  input: z.object({
    clientId: ClientIdArg,
    action: z.enum(["add_workout", "remove_workout", "add_exercise", "remove_exercise", "swap_exercise", "set_targets", "set_note", "set_lighter_weeks"]),
    assignedWorkoutId: Id.optional(),
    planExerciseId: Id.optional(),
    week: z.number().int().min(1).max(52).optional(),
    weekday: z.enum(WEEKDAYS).optional(),
    scope: z.enum(["remaining", "this_week"]).optional().describe("remaining (default) or this_week. For add_workout, remove_exercise, swap_exercise, set_targets."),
    timezone: TimeZoneArg,
    name: z.string().trim().min(1).max(LIMITS.name).optional(),
    copyFromWorkoutId: Id.optional(),
    ...exerciseRef,
    ...targets,
    text: z.string().max(LIMITS.note).optional(),
    on: z.boolean().optional(),
  }),
  async handler(ctx, args) {
    const { action, ...rest } = args;
    const sub = EDITS[action];
    const parsed = sub.input.safeParse(rest);
    if (!parsed.success) throw invalid(`${action}: ${z.prettifyError(parsed.error)}`);
    const result = await (sub.handler as (c: typeof ctx, a: unknown) => Promise<unknown>)(ctx, parsed.data);
    return { action, ...(result as object) };
  },
});
