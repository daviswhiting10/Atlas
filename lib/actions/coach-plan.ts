"use server";

/**
 * The coach's side of the one plan model: generate a plan for a client,
 * review and edit it, assign it. Every edit goes through lib/plan/edit.ts,
 * the same functions the athlete's Plan screen and the MCP tools use.
 *
 * A draft is a plan with status PAUSED: built and editable, but not the
 * client's live plan until the coach assigns it.
 */

import { CardioTarget } from "@/lib/plan/cardio-target";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import { TARGET_LIMIT_MESSAGE } from "@/lib/sessions/duration";
import { auth } from "@/lib/auth";
import { prisma } from "@/lib/db/client";
import { assignProgram, upsertProgram } from "@/lib/db/programs";
import { normalizePrefs } from "@/lib/plan/generator";
import { AICapError } from "@/lib/coach/self-serve-rules";
import { COACH_PLAN_FEATURE, saveOutline, writeOutline } from "@/lib/plan/custom-plan";
import { PROMPT_MAX, clientContext, scrubPersonal } from "@/lib/plan/client-context";
import { loadClientFacts } from "@/lib/plan/client-facts";
import { weekOf } from "@/lib/athlete/sessions";
import { isGuestEmail } from "@/lib/guest-rules";
import { createPlanForClient, ensureCatalog } from "@/lib/plan/persist";
import {
  LIMITS,
  PlanEditError,
  addExercise,
  addLastTime,
  addWorkout,
  keepGrouping,
  removeExercise,
  removeWorkout,
  setLighterWeeks,
  setPlanNote,
  setTargets,
  setWorkoutNote,
  swapExercise,
  type PlanScope,
} from "@/lib/plan/edit";
import { MAX_WEEK_NOTE, readWeekNotes, setWeekNote } from "@/lib/plan/week-notes";
import { inviteClient, notInvited } from "@/lib/clients/invite";
import { forgetAdded, recordAdded } from "@/lib/sessions/added-store";
import { requestDay } from "@/lib/sessions/request-day";

/** `code: "ai_cap"`: the day's AI requests are used up (self-serve coaches); `error` is the message to show as written. */
export type CoachResult<T = unknown> = ({ ok: true } & T) | { ok: false; error: string; code?: "ai_cap" };

const DAY_MS = 86_400_000;
const Ref = z.string().min(1).max(64);
const IsoDay = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

async function requireCoach() {
  const session = await auth();
  const workspaceId = session?.user?.workspaceId;
  if (!session?.user?.id || !workspaceId || session.user.role === "CLIENT") throw new Error("Unauthorized");
  return { workspaceId, userId: session.user.id, guest: isGuestEmail(session.user.email ?? "") };
}

/** The client must be in the coach's workspace; the plan, when named, must be that client's. */
async function scopeFor(clientId: string, assignmentId?: string): Promise<PlanScope> {
  const { workspaceId } = await requireCoach();
  const client = await prisma.clientProfile.findFirst({ where: { id: Ref.parse(clientId), workspaceId, deletedAt: null }, select: { id: true } });
  if (!client) throw new PlanEditError("not_found", "That client isn't in your workspace.");
  if (assignmentId) {
    const plan = await prisma.programAssignment.findFirst({ where: { id: Ref.parse(assignmentId), clientId, workspaceId }, select: { id: true } });
    if (!plan) throw new PlanEditError("not_found", "That plan isn't one of this client's.");
  }
  return { clientId, workspaceId, assignmentId };
}

function refresh(clientId: string, assignmentId?: string) {
  revalidatePath("/programs");
  revalidatePath(`/clients/${clientId}`);
  if (assignmentId) revalidatePath(`/clients/${clientId}/programs/${assignmentId}`);
  // The athlete sees the same plan.
  revalidatePath("/today");
  revalidatePath("/plan");
}

async function run<T extends object>(fn: () => Promise<T | void>): Promise<CoachResult<T>> {
  try {
    return { ok: true, ...((await fn()) ?? ({} as T)) };
  } catch (err) {
    if (err instanceof PlanEditError) return { ok: false, error: err.message };
    // "That's today's 25 AI requests. More tomorrow.", as written.
    if (err instanceof AICapError) return { ok: false, error: err.message, code: "ai_cap" };
    if (err instanceof z.ZodError) return { ok: false, error: "That doesn't look right. Check the values and try again." };
    console.error("[coach plan]", err);
    return { ok: false, error: "Couldn't save that change. Please try again." };
  }
}

// ── Editing (bound to one client and one plan by the page) ───────────────────

const Targets = z.object({
  sets: z.number().int().min(1).max(LIMITS.sets).optional(),
  repMin: z.number().int().min(1).max(LIMITS.seconds, TARGET_LIMIT_MESSAGE).optional(),
  repMax: z.number().int().min(1).max(LIMITS.seconds, TARGET_LIMIT_MESSAGE).optional(),
  weight: z.number().min(0).max(LIMITS.weight).nullable().optional(),
}).merge(CardioTarget);

export async function coachAddWorkout(clientId: string, assignmentId: string, raw: { week: number; name: string; copyFromWorkoutId?: string }) {
  return run(async () => {
    const input = z.object({ week: z.number().int().min(1).max(52), name: z.string().max(200), copyFromWorkoutId: Ref.optional() }).parse(raw);
    const result = await addWorkout(await scopeFor(clientId, assignmentId), input);
    refresh(clientId, assignmentId);
    return result;
  });
}

export async function coachRemoveWorkout(clientId: string, assignmentId: string, workoutId: string) {
  return run(async () => {
    await removeWorkout(await scopeFor(clientId, assignmentId), Ref.parse(workoutId));
    refresh(clientId, assignmentId);
  });
}

/**
 * Add an exercise to one workout. From the session logger (`session`), it also goes on that session's list of exercises
 * added, starting the session if need be on the logger's day (`date`, YYYY-MM-DD; today otherwise).
 */
export async function coachAddExercise(
  clientId: string,
  assignmentId: string,
  raw: { workoutId: string; slug?: string; exerciseId?: string; session?: boolean; date?: string } & z.input<typeof Targets>
): Promise<CoachResult<{ aweId: string; workoutLogId?: string }>> {
  return run(async () => {
    // A catalog slug (plan editor) or any exercise id this workspace can see (the session logger's picker).
    const input = Targets.extend({ workoutId: Ref, slug: Ref.optional(), exerciseId: Ref.optional(), session: z.boolean().optional(), date: IsoDay.optional() })
      .refine((v) => v.slug || v.exerciseId)
      .parse(raw);
    const scope = await scopeFor(clientId, assignmentId);
    const { aweId } = await addExercise(scope, input);
    const log = input.session
      ? await prisma.$transaction((tx) => recordAdded({ clientId: scope.clientId, assignedWorkoutId: input.workoutId, aweId, date: input.date ? requestDay(input.date) : undefined }, tx))
      : null;
    refresh(clientId, assignmentId);
    return { aweId, ...(log ? { workoutLogId: log.workoutLogId } : {}) };
  });
}

export async function coachRemoveExercise(clientId: string, assignmentId: string, raw: { aweId: string; workoutId: string }) {
  return run(async () => {
    const input = z.object({ aweId: Ref, workoutId: Ref }).parse(raw);
    const scope = await scopeFor(clientId, assignmentId);
    await removeExercise(scope, input.aweId);
    await forgetAdded({ clientId: scope.clientId, assignedWorkoutId: input.workoutId, aweId: input.aweId });
    refresh(clientId, assignmentId);
  });
}

/** The "Last time you added …" card in the session logger: this workout only, or it and every later unfinished one of the same workout. */
export async function coachAddLastTime(clientId: string, assignmentId: string, raw: { workoutId: string; fromNowOn: boolean; exerciseIds?: string[]; date?: string }) {
  return run(async () => {
    const input = z.object({ workoutId: Ref, fromNowOn: z.boolean(), exerciseIds: z.array(Ref).max(LIMITS.exercisesPerWorkout).optional(), date: IsoDay.optional() }).parse(raw);
    const result = await addLastTime(await scopeFor(clientId, assignmentId), { ...input, date: input.date ? requestDay(input.date) : undefined });
    refresh(clientId, assignmentId);
    return result;
  });
}

export async function coachSwapExercise(clientId: string, assignmentId: string, raw: { aweId: string; workoutId: string; slug?: string; exerciseId?: string }) {
  return run(async () => {
    const input = z
      .object({ aweId: Ref, workoutId: Ref, slug: Ref.optional(), exerciseId: Ref.optional() })
      .refine((v) => v.slug || v.exerciseId)
      .parse(raw);
    const scope = await scopeFor(clientId, assignmentId);
    await swapExercise(scope, input);
    await forgetAdded({ clientId: scope.clientId, assignedWorkoutId: input.workoutId, aweId: input.aweId, swapped: true });
    refresh(clientId, assignmentId);
  });
}

export async function coachSetTargets(clientId: string, assignmentId: string, raw: { aweId: string; workoutId: string } & z.input<typeof Targets>) {
  return run(async () => {
    const input = Targets.extend({ aweId: Ref, workoutId: Ref }).parse(raw);
    await setTargets(await scopeFor(clientId, assignmentId), input);
    refresh(clientId, assignmentId);
  });
}

/** The coach logger's "Keep for this workout from now on": a superset made (or split) there, kept in the client's plan. */
export async function coachKeepSuperset(clientId: string, assignmentId: string, raw: { workoutId: string; aweIds: string[] } | { workoutId: string; split: string }) {
  return run(async () => {
    const input = z.union([z.object({ workoutId: Ref, aweIds: z.array(Ref).min(2).max(LIMITS.exercisesPerWorkout) }), z.object({ workoutId: Ref, split: Ref })]).parse(raw);
    const grouping = "aweIds" in input ? { kind: "group" as const, aweIds: input.aweIds } : { kind: "split" as const, aweId: input.split };
    const result = await keepGrouping(await scopeFor(clientId, assignmentId), { workoutId: input.workoutId, ...grouping });
    refresh(clientId, assignmentId);
    return result;
  });
}

export async function coachSetWorkoutNote(clientId: string, assignmentId: string, raw: { workoutId: string; text: string }) {
  return run(async () => {
    const input = z.object({ workoutId: Ref, text: z.string().max(LIMITS.note * 2) }).parse(raw);
    await setWorkoutNote(await scopeFor(clientId, assignmentId), input.workoutId, input.text);
    refresh(clientId, assignmentId);
  });
}

export async function coachSetPlanNote(clientId: string, assignmentId: string, text: string) {
  return run(async () => {
    await setPlanNote(await scopeFor(clientId, assignmentId), z.string().max(LIMITS.note * 2).parse(text));
    refresh(clientId, assignmentId);
  });
}

/** Pin a note to one week of a client's plan, signed with the coach's name; empty text clears it. */
export async function coachSetWeekNote(clientId: string, assignmentId: string, raw: { week: number; title?: string; text: string }) {
  return run(async () => {
    const input = z.object({ week: z.number().int().min(1).max(52), title: z.string().max(80).optional(), text: z.string().max(MAX_WEEK_NOTE) }).parse(raw);
    const scope = await scopeFor(clientId, assignmentId);
    const { userId } = await requireCoach();
    const [plan, coach] = await Promise.all([
      prisma.programAssignment.findFirstOrThrow({ where: { id: assignmentId, clientId: scope.clientId, workspaceId: scope.workspaceId }, select: { weekNotes: true } }),
      prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
    ]);
    const by = coach?.name?.trim() ? `Coach ${coach.name.trim().split(" ")[0]}` : undefined;
    const notes = setWeekNote(readWeekNotes(plan.weekNotes), input.week, input.text, { title: input.title?.trim() || undefined, by });
    await prisma.programAssignment.update({ where: { id: assignmentId }, data: { weekNotes: notes } });
    refresh(clientId, assignmentId);
  });
}

export async function coachSetLighterWeeks(clientId: string, assignmentId: string, on: boolean) {
  return run(async () => {
    await setLighterWeeks(await scopeFor(clientId, assignmentId), z.boolean().parse(on));
    refresh(clientId, assignmentId);
  });
}

// ── Generate, assign, discard ─────────────────────────────────────────────────

/** Generate a plan for a client with the same generator the athlete uses. It starts as a draft. */
export async function generateDraftPlan(raw: { clientId: string; prefs: unknown; startDate: string }): Promise<CoachResult<{ assignmentId: string }>> {
  return run(async () => {
    const input = z.object({ clientId: Ref, prefs: z.unknown(), startDate: IsoDay }).parse(raw);
    const scope = await scopeFor(input.clientId);
    await ensureCatalog();
    const prefs = normalizePrefs(input.prefs);
    const { assignmentId } = await prisma.$transaction(
      (tx) => createPlanForClient({ workspaceId: scope.workspaceId, clientId: scope.clientId, prefs, startDate: new Date(`${input.startDate}T00:00:00`), draft: true }, tx),
      { timeout: 20_000, maxWait: 10_000 }
    );
    refresh(scope.clientId, assignmentId);
    return { assignmentId };
  });
}

/** Start a draft from one of the coach's library programs, exactly as written. */
export async function draftFromTemplate(raw: { programId: string; clientId: string; startDate: string }): Promise<CoachResult<{ assignmentId: string }>> {
  return run(async () => {
    const input = z.object({ programId: Ref, clientId: Ref, startDate: IsoDay }).parse(raw);
    const scope = await scopeFor(input.clientId);
    // A draft from the start: never the client's live plan, even for a moment, until the coach assigns it.
    const assignment = await assignProgram(scope.workspaceId, input.programId, scope.clientId, new Date(`${input.startDate}T00:00:00`), undefined, "PAUSED");
    refresh(scope.clientId, assignment.id);
    return { assignmentId: assignment.id };
  });
}

// ── Write a plan with the AI ("Describe it", intake's "Write one for me") ─────

const Prompt = z.string().max(PROMPT_MAX * 2);
const NO_OUTLINE = "Couldn't write a plan from that. Try again, or say it another way.";
const AI_FAILED = "Couldn't write the plan this time. Try again.";

/** The coach whose AI call this is. The demo (a guest) never calls the AI, as GUEST_BLOCKED keeps it off /api/ai. */
async function aiCoach(): Promise<string> {
  const { userId, guest } = await requireCoach();
  if (guest) throw new PlanEditError("invalid", "Not available in the demo");
  return userId;
}

/**
 * The AI's plan for this client, saved as a draft (PAUSED, its own program kept out of My programs): nothing reaches the
 * client until the coach assigns it. The AI call is the coach's (their user id and workspace), so it counts against the
 * coach's daily AI cap. Sent: the prompt and what's known about the client (lib/plan/client-context), never their name,
 * email, phone or birthday. A failed generation writes nothing.
 */
async function writeDraft(scope: PlanScope, coachId: string, rawPrompt: string, startDate?: string): Promise<{ assignmentId: string; name: string }> {
  const prompt = rawPrompt.replace(/[ \t]+/g, " ").trim().slice(0, PROMPT_MAX);
  if (prompt.length < 3) throw new PlanEditError("invalid", "Describe the plan first.");
  const facts = await loadClientFacts({ id: scope.clientId, workspaceId: scope.workspaceId });
  const context = clientContext(prompt, facts);
  const prefs = {
    ...normalizePrefs({ ...(facts.athletePrefs ?? {}), daysPerWeek: context.daysPerWeek, equipment: context.equipment }),
    goalText: scrubPersonal(prompt, facts.fullName),
  };
  let outline;
  try {
    outline = await writeOutline({ prefs, context: context.text, workspaceId: scope.workspaceId, userId: coachId, feature: COACH_PLAN_FEATURE });
  } catch (err) {
    if (err instanceof AICapError) throw err;
    console.error("[coach plan] AI", err);
    throw new PlanEditError("invalid", AI_FAILED);
  }
  if (!outline) throw new PlanEditError("invalid", NO_OUTLINE);
  const start = startDate ? new Date(`${startDate}T00:00:00`) : new Date();
  // Trimmed to the client's own session length when they chose one; otherwise the coach's words decide.
  const minutes = facts.athletePrefs?.minutes ? prefs.minutes : undefined;
  const saved = await saveOutline({ outline, clientId: scope.clientId, workspaceId: scope.workspaceId, startDate: start, status: "PAUSED", library: false, goalText: prompt, minutes });
  return { assignmentId: saved.assignmentId, name: saved.name };
}

/**
 * "Describe it" (and intake's "Write one for me", after saveIntake): the AI writes a draft from the coach's words and
 * what's known about the client. 15-50 s. Returns the draft to open (/clients/{clientId}/programs/{assignmentId}).
 */
export async function writeDraftPlan(raw: { clientId: string; prompt: string; startDate?: string }): Promise<CoachResult<{ assignmentId: string; name: string }>> {
  return run(async () => {
    const input = z.object({ clientId: Ref, prompt: Prompt, startDate: IsoDay.optional() }).parse(raw);
    const scope = await scopeFor(input.clientId);
    const draft = await writeDraft(scope, await aiCoach(), input.prompt, input.startDate);
    refresh(scope.clientId, draft.assignmentId);
    return draft;
  });
}

/**
 * Regenerate: a new draft from the same (or edited) words. The new one is written first and the old one discarded after,
 * so a failed generation keeps the old draft as it was. `prompt` left out: the words the old draft was written from.
 */
export async function regenerateDraftPlan(raw: { clientId: string; assignmentId: string; prompt?: string }): Promise<CoachResult<{ assignmentId: string; name: string }>> {
  return run(async () => {
    const input = z.object({ clientId: Ref, assignmentId: Ref, prompt: Prompt.optional() }).parse(raw);
    const scope = await scopeFor(input.clientId, input.assignmentId);
    const userId = await aiCoach();
    const old = await prisma.programAssignment.findFirst({ where: { id: input.assignmentId, clientId: scope.clientId, workspaceId: scope.workspaceId, status: "PAUSED" }, select: { id: true, goalText: true } });
    if (!old) throw new PlanEditError("not_found", "That draft has already been assigned or removed.");
    const prompt = input.prompt?.trim() ? input.prompt : old.goalText ?? "";
    const draft = await writeDraft(scope, userId, prompt);
    try {
      await discardDraft(scope, old.id);
    } catch (err) {
      // The new draft stands; the old one is still there to discard by hand.
      console.error("[coach plan] regenerate: old draft not discarded", err);
    }
    refresh(scope.clientId, draft.assignmentId);
    return draft;
  });
}

/** Coach goal codes as the library's category tags (lib/programs/categories), so a saved program files under its goal. */
const CATEGORY_OF_GOAL: Record<string, string> = { weight_loss: "Weight Loss", hypertrophy: "Hypertrophy", performance: "Strength", pain_mgmt: "Corrective", general: "General Fitness" };

/**
 * "Save to My programs": the plan as it stands now (the coach's edits included) becomes a library program, one block per
 * week, each workout on its day. Not kept: workout and week notes, and an exercise's cardio mode (a program has no place
 * for them); the plan's note becomes the program's description. The plan itself is unchanged.
 */
export async function saveDraftToLibrary(raw: { clientId: string; assignmentId: string }): Promise<CoachResult<{ programId: string; name: string }>> {
  return run(async () => {
    const input = z.object({ clientId: Ref, assignmentId: Ref }).parse(raw);
    const scope = await scopeFor(input.clientId, input.assignmentId);
    const plan = await prisma.programAssignment.findFirstOrThrow({
      where: { id: input.assignmentId, clientId: scope.clientId, workspaceId: scope.workspaceId },
      select: {
        name: true,
        notes: true,
        startDate: true,
        client: { select: { primaryGoal: true } },
        assignedWorkouts: {
          orderBy: [{ scheduledDate: "asc" }, { order: "asc" }],
          select: { name: true, scheduledDate: true, exercises: { orderBy: { order: "asc" }, select: { exerciseId: true, prescribedSets: true, notes: true, section: true } } },
        },
      },
    });
    if (plan.assignedWorkouts.length === 0) throw new PlanEditError("invalid", "This plan has no workouts to save.");
    const start = new Date(plan.startDate);
    start.setHours(0, 0, 0, 0);
    const weeks = Math.max(...plan.assignedWorkouts.map((w) => weekOf(w.scheduledDate.getTime(), start.getTime())));
    const blocks = Array.from({ length: weeks }, (_, i) => ({ name: `Week ${i + 1}`, order: i + 1, weeks: 1, workouts: [] as Array<{ name: string; dayOfWeek: number; order: number; exercises: Array<{ exerciseId: string; order: number; prescribedSets: never; notes: string | null; section: string | null }> }> }));
    for (const w of plan.assignedWorkouts) {
      const week = weekOf(w.scheduledDate.getTime(), start.getTime());
      const day = Math.round((new Date(w.scheduledDate).setHours(0, 0, 0, 0) - start.getTime()) / DAY_MS) - (week - 1) * 7 + 1;
      const block = blocks[week - 1];
      block.workouts.push({
        name: w.name,
        dayOfWeek: Math.min(7, Math.max(1, day)),
        order: block.workouts.length + 1,
        exercises: w.exercises.map((e, j) => ({ exerciseId: e.exerciseId, order: j + 1, prescribedSets: e.prescribedSets as never, notes: e.notes, section: e.section })),
      });
    }
    const goal = CATEGORY_OF_GOAL[plan.client.primaryGoal ?? ""];
    const program = await upsertProgram(scope.workspaceId, {
      name: plan.name.slice(0, 120),
      description: plan.notes ?? null,
      goalTags: { goals: goal ? [goal] : [], conditions: [] },
      blocks,
    });
    revalidatePath("/programs");
    revalidatePath("/intake");
    return { programId: program.id, name: program.name };
  });
}

/**
 * Make a draft the client's live plan. The plan's dates move to the chosen
 * start; any plan that was live is completed (its logged history stays).
 */
/** What "Assign and invite" did about the invite. The plan is assigned either way. */
export type AssignInvite = { sent: true; emailed: boolean; link: string; email: string; expiresInDays: number } | { sent: false; error: string };

export async function assignDraftPlan(raw: { clientId: string; assignmentId: string; startDate: string; invite?: boolean }): Promise<CoachResult<{ invite?: AssignInvite }>> {
  return run(async () => {
    const input = z.object({ clientId: Ref, assignmentId: Ref, startDate: IsoDay, invite: z.boolean().optional() }).parse(raw);
    const scope = await scopeFor(input.clientId, input.assignmentId);
    const draft = await prisma.programAssignment.findFirst({
      where: { id: input.assignmentId, clientId: scope.clientId, workspaceId: scope.workspaceId, status: "PAUSED" },
      select: { id: true, startDate: true, sourceProgramId: true, assignedWorkouts: { select: { id: true, scheduledDate: true, workoutLog: { select: { id: true, date: true } } } } },
    });
    if (!draft) throw new PlanEditError("not_found", "That draft has already been assigned or removed.");

    const start = new Date(`${input.startDate}T00:00:00`);
    const shiftDays = Math.round((start.getTime() - draft.startDate.getTime()) / DAY_MS);

    await prisma.$transaction(async (tx) => {
      await tx.programAssignment.updateMany({ where: { clientId: scope.clientId, workspaceId: scope.workspaceId, status: "ACTIVE" }, data: { status: "COMPLETED" } });
      if (shiftDays !== 0) {
        for (const w of draft.assignedWorkouts) {
          const d = new Date(w.scheduledDate);
          d.setDate(d.getDate() + shiftDays);
          await tx.assignedWorkout.update({ where: { id: w.id }, data: { scheduledDate: d } });
          // Sessions already logged against it (from a sheet import) move with it.
          if (w.workoutLog) {
            const logged = new Date(w.workoutLog.date);
            logged.setDate(logged.getDate() + shiftDays);
            await tx.workoutLog.update({ where: { id: w.workoutLog.id }, data: { date: logged } });
          }
        }
      }
      await tx.programAssignment.update({ where: { id: draft.id }, data: { status: "ACTIVE", startDate: start } });
      await tx.program.updateMany({ where: { id: draft.sourceProgramId, workspaceId: scope.workspaceId, isDraft: true }, data: { isDraft: false } });
    });
    // "Assign and invite": the same invite as the Invite button, only for a client who isn't invited yet (checked
    // here, not taken from the button). The plan is assigned first, so a failed invite never undoes it.
    let invite: AssignInvite | undefined;
    if (input.invite && (await notInvited(scope.clientId, scope.workspaceId))) {
      try {
        const r = await inviteClient(scope.clientId, scope.workspaceId);
        invite = r.ok ? { sent: true, emailed: r.emailed, link: r.link, email: r.email, expiresInDays: r.expiresInDays } : { sent: false, error: r.error };
      } catch (err) {
        console.error("[assign and invite]", err);
        invite = { sent: false, error: "Couldn't send the invite. Try Invite on their profile." };
      }
    }
    refresh(scope.clientId, draft.id);
    return invite ? { invite } : {};
  });
}

/** Throw away a draft that was never assigned. Live plans can't be discarded here. */
export async function discardDraftPlan(raw: { clientId: string; assignmentId: string }): Promise<CoachResult> {
  return run(async () => {
    const input = z.object({ clientId: Ref, assignmentId: Ref }).parse(raw);
    const scope = await scopeFor(input.clientId, input.assignmentId);
    await discardDraft(scope, input.assignmentId);
    refresh(scope.clientId);
  });
}

async function discardDraft(scope: PlanScope, assignmentId: string) {
  const draft = await prisma.programAssignment.findFirst({
    where: { id: assignmentId, clientId: scope.clientId, workspaceId: scope.workspaceId, status: "PAUSED" },
    select: { id: true, sourceProgram: { select: { id: true, isTemplate: true, _count: { select: { assignments: true } } } } },
  });
  if (!draft) throw new PlanEditError("not_found", "Only an unassigned draft can be discarded.");
  await prisma.$transaction(async (tx) => {
    // A draft can only have logged sessions if they came in with it (a sheet import): they go with it,
    // so importing the sheet again never doubles the history.
    const imported = await tx.workoutLog.findMany({ where: { assignedWorkout: { programAssignmentId: draft.id } }, select: { id: true } });
    if (imported.length > 0) {
      await tx.setLog.deleteMany({ where: { workoutLogId: { in: imported.map((l) => l.id) } } });
      await tx.workoutLog.deleteMany({ where: { id: { in: imported.map((l) => l.id) } } });
    }
    await tx.programAssignment.delete({ where: { id: draft.id } });
    // A program generated for this draft alone goes with it; a library program stays.
    if (!draft.sourceProgram.isTemplate && draft.sourceProgram._count.assignments === 1) {
      await tx.program.delete({ where: { id: draft.sourceProgram.id } });
    }
  });
}

/**
 * Delete one of a client's plans: its scheduled workouts go with it. A draft
 * is discarded as above. For a plan that has run, sessions already logged
 * stay as the client's history (their progress and records don't change);
 * they just no longer point at a plan.
 */
export async function deletePlan(raw: { clientId: string; assignmentId: string }): Promise<CoachResult> {
  const input = z.object({ clientId: Ref, assignmentId: Ref }).safeParse(raw);
  if (!input.success) return { ok: false, error: "That plan couldn't be found." };
  const found = await prisma.programAssignment.findFirst({ where: { id: input.data.assignmentId, clientId: input.data.clientId }, select: { status: true } });
  if (found?.status === "PAUSED") return discardDraftPlan(input.data);

  return run(async () => {
    const scope = await scopeFor(input.data.clientId, input.data.assignmentId);
    const plan = await prisma.programAssignment.findFirst({
      where: { id: input.data.assignmentId, clientId: scope.clientId, workspaceId: scope.workspaceId },
      select: { id: true, sourceProgram: { select: { id: true, isTemplate: true, _count: { select: { assignments: true } } } } },
    });
    if (!plan) throw new PlanEditError("not_found", "That plan has already been deleted.");
    await prisma.$transaction(async (tx) => {
      await tx.setLog.updateMany({ where: { assignedWorkoutExercise: { assignedWorkout: { programAssignmentId: plan.id } } }, data: { assignedWorkoutExerciseId: null } });
      await tx.workoutLog.updateMany({ where: { assignedWorkout: { programAssignmentId: plan.id } }, data: { assignedWorkoutId: null } });
      await tx.programAssignment.delete({ where: { id: plan.id } });
      if (!plan.sourceProgram.isTemplate && plan.sourceProgram._count.assignments === 1) {
        await tx.program.delete({ where: { id: plan.sourceProgram.id } });
      }
    });
    refresh(scope.clientId);
  });
}
