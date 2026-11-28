/**
 * Shared input pieces for MCP tools.
 *
 * Two validation styles, on purpose:
 *  - Identifiers, dates and enums are STRICT. A malformed id is rejected.
 *  - Training values an AI client proposes (weight, reps, RPE) are COERCED
 *    to a safe value rather than rejecting the whole call, the same rule
 *    SetSchema in lib/validations/program.ts follows.
 *  - Except weight: a weight that can't be read ("heavy", "80 stone", 99999) fails the call, naming the set, and nothing
 *    is written. A quiet null would save the set as bodyweight (see poundsFrom).
 */

import { z } from "zod";
import { LB_PER_KG } from "@/lib/athlete/body-weight";

export { ProgramBodySchema, SetSchema } from "@/lib/validations/program";

export const Id = z
  .string()
  .min(1)
  .max(64)
  .regex(/^[A-Za-z0-9_-]+$/, "Not a valid id");

export const ClientIdArg = Id.optional().describe(
  "The client to act on. Required when calling as a coach. Athletes may omit it — it always resolves to their own profile."
);

export const IsoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, "Use an ISO date, YYYY-MM-DD");

export const TimeZoneArg = z
  .string()
  .max(64)
  .optional()
  .describe("The person's IANA timezone, e.g. America/New_York: which calendar day a session is on, and what 'today' is. Always pass it when you know or can infer it (after 7 pm in New York it is already tomorrow in UTC). Left out: the zone saved from their device, else their goal's, else UTC.");

export const MOVEMENT_PATTERNS = [
  "SQUAT",
  "HINGE",
  "HORIZONTAL_PUSH",
  "VERTICAL_PUSH",
  "HORIZONTAL_PULL",
  "VERTICAL_PULL",
  "LUNGE",
  "CARRY",
  "ROTATION",
  "ANTI_ROTATION",
  "LOCOMOTION",
] as const;

/**
 * A set's weight as sent: a number (pounds, or kilograms with unit "kg"), or a number with its unit written in
 * ("80kg", "80 kg", "176 lb"). Read by poundsFrom in the handler, never coerced: weights are pounds in Atlas.
 */
export const WeightArg = z
  .union([z.number(), z.string().max(40)])
  .nullable()
  .optional()
  .describe('Pounds, e.g. 185. For kilograms pass unit "kg" (80 with unit "kg" is saved as 176.5 lb). null or omitted for bodyweight.');
export const UnitArg = z.enum(["lb", "kg"]).optional().describe('The unit of weight: "lb" (the default) or "kg".');

const UNIT_WORDS: Record<string, "lb" | "kg"> = { lb: "lb", lbs: "lb", pound: "lb", pounds: "lb", kg: "kg", kgs: "kg", kilo: "kg", kilos: "kg", kilogram: "kg", kilograms: "kg" };

/**
 * Pounds from what was sent, or why it can't be read. Absent or null is bodyweight (null); nothing else is. Kilograms
 * become pounds rounded to the nearest 0.5 lb (80 kg = 176.37 → 176.5): within a quarter pound of the true weight,
 * still telling 1.25 kg steps apart, and a number the logger shows as written.
 */
export function poundsFrom(weight: number | string | null | undefined, unit: "lb" | "kg" | undefined, max = 2000): { lb: number | null; from?: string } | { error: string } {
  if (weight == null) return { lb: null };
  let value: number;
  let written = unit;
  if (typeof weight === "number") value = weight;
  else {
    const m = weight.trim().toLowerCase().match(/^(\d+(?:\.\d+)?)\s*([a-z]*)\.?$/);
    const word = m?.[2] ? UNIT_WORDS[m[2]] : undefined;
    if (!m || (m[2] && !word)) return { error: `"${weight}" isn't a weight. Send a number of pounds, or a number with unit "kg".` };
    if (word && unit && word !== unit) return { error: `"${weight}" says ${word} but unit says ${unit}.` };
    value = Number(m[1]);
    written = word ?? unit;
  }
  if (!Number.isFinite(value) || value < 0) return { error: `${JSON.stringify(weight)} isn't a weight.` };
  const lb = written === "kg" ? Math.round(value * LB_PER_KG * 2) / 2 : value;
  if (lb > max) return { error: `${JSON.stringify(weight)}${unit ? ` ${unit}` : ""} is over ${max} lb.` };
  return written === "kg" ? { lb, from: `${value} kg` } : { lb };
}

/** One logged set as proposed by an AI client: ids strict, training values coerced. */
export const LoggedSetInput = z.object({
  exerciseId: Id,
  setNumber: z.number().int().min(1).max(20),
  weight: WeightArg,
  unit: UnitArg,
  reps: z.number().int().min(0).max(14400).nullable().catch(null).describe("Reps, or seconds for a timed set (900 = 15 min; up to 14400 s = 240 min)."),
  rpe: z.number().min(1).max(10).nullable().optional().catch(null),
  implements: z
    .union([z.literal(1), z.literal(2)])
    .nullable()
    .optional()
    .catch(null)
    .describe("Dumbbells and kettlebells only: 2 = one in each hand (the weight is per bell), 1 = one bell. Omitted: the exercise's usual."),
});
