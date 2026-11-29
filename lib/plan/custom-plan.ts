/**
 * A plan for a goal the built-in goals don't cover (lib/plan/custom-goal): the AI writes an outline, the names go through
 * the matcher MCP's create_plan_from_outline uses (resolveForClient), and it is saved by the same writer (saveSheetPlan)
 * as the live plan. The coach note is the plan's note and week 1's note (Today shows it).
 */
import { prisma } from "@/lib/db/client";
import { callAI, MODELS } from "@/lib/ai/client";
import { resolveForClient } from "@/lib/programs/resolve-exercise";
import { saveSheetPlan } from "@/lib/programs/save-sheet-plan";
import { CLOSEST_FIT, OUTLINE_SYSTEM, missesLongRun, outlineToGrid, outlineUserMessage, readOutline } from "./custom-goal";
import { createPlanForClient } from "./persist";
import type { Prefs } from "./generator";

export const CUSTOM_PLAN_FEATURE = "custom-plan";
/** Outlines a person may have written a day (counted from the usage log, so it holds across servers). */
export const CUSTOM_PLANS_PER_DAY = 5;

export const customPlansToday = (userId: string) =>
  prisma.usageLog.count({ where: { userId, feature: CUSTOM_PLAN_FEATURE, createdAt: { gte: new Date(Date.now() - 24 * 3_600_000) } } });

/** Writes the plan, or returns null when the AI's outline can't be used (the caller falls back to the generator). */
export async function buildCustomPlan(input: { workspaceId: string; clientId: string; userId: string; prefs: Prefs; startDate: Date }): Promise<{ assignmentId: string; name: string } | null> {
  const ask = async (extra = "") => {
    const reply = await callAI({ system: OUTLINE_SYSTEM, user: outlineUserMessage(input.prefs) + extra, model: MODELS.sonnet, maxTokens: 6000, feature: CUSTOM_PLAN_FEATURE, workspaceId: input.workspaceId, userId: input.userId });
    return readOutline(reply.content);
  };
  let outline = await ask();
  // A race with no long run that builds: asked once more, plainly.
  if (!outline || missesLongRun(input.prefs.goalText, outline)) outline = await ask('\nInclude an exercise named exactly "Long Run" every week, with "byWeek" building toward the race.');
  if (!outline) {
    console.error("[custom plan] outline unreadable");
    return null;
  }
  const grid = outlineToGrid(outline);
  const client = { id: input.clientId, workspaceId: input.workspaceId };
  const found = await resolveForClient(Array.from(new Set(grid.days.flatMap((d) => d.exercises.map((e) => e.name)))), client);
  const start = new Date(input.startDate);
  start.setHours(0, 0, 0, 0);
  const saved = await saveSheetPlan({
    workspaceId: input.workspaceId,
    clientId: input.clientId,
    grid,
    name: outline.name,
    goals: [],
    weekOneStart: start,
    today: new Date(start.getTime() + 12 * 3_600_000),
    context: { durationWeeks: outline.weeks, trainingDays: null, startAtWeek: 1 },
    history: false,
    status: "ACTIVE",
    matched: found,
  });
  await prisma.programAssignment.update({
    where: { id: saved.assignmentId },
    data: { goalText: input.prefs.goalText ?? null, ...(outline.note && { weekNotes: [{ week: 1, title: "Coach note", text: outline.note, by: "Atlas" }] }) },
  });
  return { assignmentId: saved.assignmentId, name: outline.name };
}

/** The AI's plan for a goal the built-in goals don't cover; if it can't be written, the generator's, with the closest-fit line. */
export async function customPlanOrClosest(input: { workspaceId: string; clientId: string; userId: string; prefs: Prefs; startDate: Date }): Promise<"custom" | "closest"> {
  try {
    if (await buildCustomPlan(input)) return "custom";
  } catch (err) {
    console.error("[custom plan]", err);
  }
  await prisma.$transaction(
    async (tx) => {
      const plan = await createPlanForClient({ workspaceId: input.workspaceId, clientId: input.clientId, prefs: input.prefs, startDate: input.startDate }, tx);
      await tx.programAssignment.update({ where: { id: plan.assignmentId }, data: { weekNotes: [{ week: 1, text: CLOSEST_FIT }] } });
    },
    { timeout: 20_000, maxWait: 10_000 }
  );
  return "closest";
}
