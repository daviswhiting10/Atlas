/**
 * Builds the MCP server for one caller. The caller is bound here, by
 * closure: tool handlers receive it from this function and never from the
 * arguments an AI client sends.
 */

import { McpServer, ResourceTemplate } from "@modelcontextprotocol/server";
import { z } from "zod";
import { prisma } from "@/lib/db/client";
import type { AuditSink } from "./audit";
import type { McpCaller, McpTransport } from "./context";
import { lookupClient, lookupOwnClient } from "./data";
import { allowMcpWrite } from "./write-limit";
import { executeTool, type ToolDef, type ToolDeps, type ToolResult } from "./tool";
import { getExerciseHistory, getWorkoutHistory, logOffPlanWorkout, logWorkout, moveSession } from "./tools/workouts";
import { analyzeProgress } from "./tools/progress";
import { generateProgram, getActiveProgram } from "./tools/programs";
import { searchExercises } from "./tools/exercises";
import { getTrainingRecommendations, getUserFitnessProfile } from "./tools/coaching";
import { editPlan } from "./tools/plan";
import { createPlanFromOutline } from "./tools/outline";

/**
 * Thirteen tools, each a whole job: read the athlete, the plan, the history and
 * the progress; get next-session advice; find an exercise; log a plan session or an off-plan one;
 * move a session to another day; edit the plan; write a new plan from an outline; and (for coaches) draft a program.
 */
export const TOOLS: ToolDef[] = [
  getUserFitnessProfile,
  getActiveProgram,
  getWorkoutHistory,
  getExerciseHistory,
  analyzeProgress,
  getTrainingRecommendations,
  searchExercises,
  logWorkout,
  logOffPlanWorkout,
  moveSession,
  editPlan,
  createPlanFromOutline,
  generateProgram,
];

/** Writes the audit row. A failed write is reported, never thrown: an audit outage must not take the tools down. */
export const prismaAuditSink: AuditSink = async (entry) => {
  await prisma.auditLog.create({ data: entry });
};

export const defaultDeps = (transport: McpTransport, tokenId: string | null = null): ToolDeps => ({ lookupClient, lookupOwn: lookupOwnClient, audit: prismaAuditSink, transport, tokenId, allowWrite: allowMcpWrite });

/**
 * Advertise a tool's real JSON Schema to clients, but let every call through
 * to our own pipeline. Validation happens there (lib/mcp/tool.ts) so that a
 * malformed call is audit-logged like any other, instead of being rejected
 * by the SDK before we ever see it.
 */
function advertise(schema: z.ZodObject) {
  const jsonSchema = () => z.toJSONSchema(schema, { io: "input", unrepresentable: "any" }) as Record<string, unknown>;
  return {
    "~standard": {
      version: 1 as const,
      vendor: "atlas",
      validate: (value: unknown) => ({ value: (value ?? {}) as Record<string, unknown> }),
      jsonSchema: { input: jsonSchema, output: jsonSchema },
    },
  };
}

const STATUS: Record<Exclude<ToolResult["outcome"], "ok">, string> = {
  validation_error: "400 invalid arguments",
  forbidden: "403 forbidden",
  not_found: "404 not found",
  rate_limited: "429 rate limited",
  error: "500 error",
};

function toCallResult(result: ToolResult) {
  if (result.outcome === "ok") {
    return { content: [{ type: "text" as const, text: JSON.stringify(result.data, null, 2) }] };
  }
  return { isError: true, content: [{ type: "text" as const, text: `${STATUS[result.outcome]}: ${result.message}` }] };
}

/** What to do so "done" is true: shared by the athlete's and the coach's instructions. */
export const RULES =
  "When the user reports sets they already did, log them with log_workout and complete: true, unless they say they are still training: an open workout is not in History or Progress, and the result says so. edit_plan's swap_exercise, remove_exercise and set_targets apply to that workout in every remaining week unless the user asks for this week only (scope: this_week); say how many weeks changed. Add a workout on a weekday (edit_plan add_workout with weekday: \"friday\") so it lands on that day in each remaining week; say the dates it landed on. To move a session to another day (\"move yesterday's session to today\"), use move_session with its workoutLogId from get_workout_history.";

export function createMcpServer(caller: McpCaller, deps: ToolDeps): McpServer {
  const server = new McpServer(
    { name: "atlas", version: "1.0.0" },
    {
      instructions:
        caller.role === "CLIENT"
          ? `Atlas training data for one athlete. Every tool acts on the signed-in athlete's own data; clientId can be omitted. Every result starts with actedOn; say what you logged or changed. Start with get_active_program (the plan, and the ids edits take) or analyze_progress (trends and records). get_training_recommendations says what to do next session and which lifts have stalled. Change the plan with edit_plan, write a new one with create_plan_from_outline (self-serve athletes), and record a session with log_workout (a plan workout) or log_off_plan_workout (anything else: a run, a walk, lifts with no plan workout); nothing deletes logged history. ${RULES} Pass the user's timezone (their IANA zone) to every tool that takes it whenever you know it, so today is their today; left out, Atlas uses the zone saved from their device, else UTC. Weights are in pounds; for kilograms pass unit: "kg" on the set, and say the pounds the result stored.`
          : `Atlas coaching data for one workspace. Whenever the user names a client (or means one), pass that client's clientId. With no clientId, a tool acts on the coach's OWN training ("my workout", "build me a plan"), when they train in Atlas. Every result starts with actedOn: tell the user whose data you read or changed ("Logged for you" or "Logged for <client name>"), and if it isn't who they meant, say so before doing anything else. Start with get_active_program (the plan, and the ids edits take) or analyze_progress (trends and records). get_training_recommendations says what to do next session and which lifts have stalled. Change a plan with edit_plan, write a new plan with create_plan_from_outline (a draft for a client; live at once for the coach's own training), and record a session with log_workout (a plan workout) or log_off_plan_workout (a run, a walk, lifts with no plan workout). ${RULES} Pass the user's timezone (their IANA zone) to every tool that takes it whenever you know it, so today is their today; left out, Atlas uses the zone saved from their device, else UTC. generate_program drafts a program as text and saves nothing. Weights are in pounds; for kilograms pass unit: "kg" on the set, and say the pounds the result stored.`,
    }
  );

  for (const def of TOOLS) {
    server.registerTool(
      def.name,
      {
        title: def.title,
        description: def.description,
        inputSchema: advertise(def.input),
        annotations: {
          readOnlyHint: def.permission !== "write",
          destructiveHint: false,
          idempotentHint: def.permission !== "generate",
          openWorldHint: def.permission === "generate",
        },
      },
      async (args) => toCallResult(await executeTool(def, caller, args, deps))
    );
  }

  registerResources(server, caller, deps);
  return server;
}

// ── Resources ───────────────────────────────────────────────────────────────
// Read-only context an AI client can pull in. Each one runs the matching
// tool through the same pipeline, so scoping and audit logging are identical.

type ResourceSpec = {
  name: string;
  template: string;
  title: string;
  description: string;
  /** Tools to run, in order; their results are merged under these keys. */
  parts: Array<{ key: string; tool: ToolDef }>;
};

const RESOURCES: ResourceSpec[] = [
  {
    name: "client-summary",
    template: "atlas://clients/{clientId}/summary",
    title: "Client summary",
    description: "Profile, goal, status, key lifts and recent milestones.",
    parts: [{ key: "profile", tool: getUserFitnessProfile }],
  },
  {
    name: "client-active-program",
    template: "atlas://clients/{clientId}/program/active",
    title: "Active program",
    description: "The client's current plan with the next and upcoming workouts.",
    parts: [{ key: "activeProgram", tool: getActiveProgram }],
  },
  {
    name: "client-exercise-history",
    template: "atlas://clients/{clientId}/exercises/{exerciseId}/history",
    title: "Exercise history",
    description: "Per-session estimated 1-rep max and set history for one lift.",
    parts: [{ key: "history", tool: getExerciseHistory }],
  },
  {
    name: "client-progress",
    template: "atlas://clients/{clientId}/progress",
    title: "Progress",
    description: "Strength series, weekly volume, body-weight trend and personal records.",
    // analyze_progress includes the personal records.
    parts: [{ key: "progress", tool: analyzeProgress }],
  },
];

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

function registerResources(server: McpServer, caller: McpCaller, deps: ToolDeps) {
  for (const spec of RESOURCES) {
    const needsExercise = spec.template.includes("{exerciseId}");
    server.registerResource(
      spec.name,
      new ResourceTemplate(spec.template, {
        // Only list what this caller can actually read. An athlete sees their
        // own resources; a coach discovers clients through the tools instead
        // of having the whole roster enumerated here.
        list:
          caller.role === "CLIENT" && caller.clientProfileId && !needsExercise
            ? async () => ({
                resources: [
                  {
                    uri: spec.template.replace("{clientId}", caller.clientProfileId as string),
                    name: spec.name,
                    title: spec.title,
                    description: spec.description,
                    mimeType: "application/json",
                  },
                ],
              })
            : undefined,
      }),
      { title: spec.title, description: spec.description, mimeType: "application/json" },
      async (uri, variables) => {
        const args = { clientId: one(variables.clientId), ...(needsExercise && { exerciseId: one(variables.exerciseId) }) };
        const merged: Record<string, unknown> = {};
        for (const part of spec.parts) {
          // Audited under its own name so resource reads are distinguishable from tool calls.
          const result = await executeTool({ ...part.tool, name: `resource:${spec.name}:${part.tool.name}` } as ToolDef, caller, args, deps);
          if (result.outcome !== "ok") throw new Error(`${STATUS[result.outcome]}: ${result.message}`);
          merged[part.key] = result.data;
        }
        return { contents: [{ uri: uri.href, mimeType: "application/json", text: JSON.stringify(merged, null, 2) }] };
      }
    );
  }
}
