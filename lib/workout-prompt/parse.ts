/**
 * "What did you do?" → a workout to confirm: the AI reads the words into exercises and sets (the shape MCP's
 * log_off_plan_workout takes), then the names go through the same matcher the MCP tools use (resolveForClient),
 * in preview mode: nothing is written, a name with no match is left new until the session is saved.
 */
import { callAI, MODELS } from "@/lib/ai/client";
import { resolveForClient } from "@/lib/programs/resolve-exercise";
import { PROMPT_MAX, SYSTEM, readReply, shapeWorkout } from "./shape";
import type { ParseResult } from "./types";

export { PROMPT_MAX };

/** Read a prompt for this person. Writes nothing (the AI call's usage log aside). */
export async function parseWorkoutPrompt(prompt: string, client: { id: string; workspaceId: string }, userId?: string): Promise<ParseResult> {
  const text = prompt.trim().slice(0, PROMPT_MAX);
  if (text.length < 3) return { ok: false, error: "Say what you did, for example \"bench 185x8 and a 20-minute run\"." };
  const reply = await callAI({ system: SYSTEM, user: text, model: MODELS.haiku, maxTokens: 1500, feature: "prompt-log", workspaceId: client.workspaceId, userId });
  const shaped = shapeWorkout(readReply(reply.content));
  if (!shaped.ok) return shaped;
  const w = shaped.workout;
  const names = Array.from(new Set(w.exercises.map((e) => e.asWritten)));
  const found = names.length > 0 ? await resolveForClient(names, client, { create: false }) : new Map();
  return {
    ok: true,
    workout: {
      ...w,
      exercises: w.exercises.map((e) => {
        const hit = found.get(e.asWritten);
        return { ...e, exerciseId: hit?.id || null, name: hit?.id ? hit.name : e.asWritten };
      }),
    },
  };
}
