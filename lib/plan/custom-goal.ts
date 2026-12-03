/**
 * A goal in the person's own words that the four built-in goals don't cover ("first half marathon in 12 weeks plus 2
 * lifting days, left knee sore", "get my first pull-up") is written by the AI as an outline, the same shape MCP's
 * create_plan_from_outline takes, and saved through the sheet importer's writer. The built-in goals keep the generator.
 * Pure: no I/O.
 */
import { z } from "zod";
import { interpretGoal } from "./goal";
import { parseSetsReps, type SheetGrid } from "@/lib/programs/sheet-plan";
import type { Prefs } from "./generator";

/** Running, racing and other sports: the generator has no sessions for them, whatever else the words say. */
const ENDURANCE = /\b(run|runs|running|runner|jog\w*|race|races|marathon|half[- ]?marathon|ultra|\d+\s?(k|km|mi|miles?)|5k|10k|triathlon|ironman|duathlon|swim\w*|cycl\w*|bike|biking|hyrox|spartan|rowing|sport|season|soccer|basketball|football|hockey|tennis|golf|climb\w*|hik(e|es|ing))\b/i;
/** A skill as the goal ("my first pull-up"): the generator only treats these as exercises. */
const SKILL = /\b(pull[- ]?ups?|chin[- ]?ups?|muscle[- ]?ups?|handstand\w*|push[- ]?ups?|pistol\w*|splits|dips?|front lever|l[- ]?sit)\b/i;

/**
 * Does this goal go to the AI outline instead of the generator?
 *  - it names a run, race or sport (the generator has no cardio sessions to build up), or
 *  - it names a skill (pull-up, handstand) and no built-in goal, or
 *  - it names no built-in goal at all and says more than a couple of words ("train 3 days around a bad shoulder").
 * A built-in goal in words ("build bigger glutes, my knees are dodgy"), a tile with no words, or two words keep the generator.
 */
export function isCustomGoal(goalText: string | null | undefined): boolean {
  const t = (goalText ?? "").trim();
  if (!t) return false;
  if (ENDURANCE.test(t)) return true;
  const read = interpretGoal(t);
  if (read.goal) return false;
  if (SKILL.test(t)) return true;
  return t.split(/\s+/).length >= 3;
}

export const OUTLINE_SYSTEM = `You are an experienced strength and endurance coach. Write a training plan for exactly what the person typed.

Reply with JSON only, no prose, in this shape:
{"name": string (max 60 chars), "weeks": integer 4-16, "note": string (the coach note, max 350 chars), "days": [{"name": string (max 40 chars), "exercises": [{"exercise": string, "prescription": string, "byWeek": string[] (optional), "notes": string (optional, max 120 chars)}]}]}

Rules:
- "days" is one week: one entry per training day, in order. Use the number of days they asked for (their words win over the "days per week" setting).
- "prescription" is sets x reps as a coach writes it: "3x8-10", "5x5", "3x30 sec", "1x25 min". Whole numbers only.
- Runs, rides, swims and other cardio are their own exercises ("Easy Run", "Long Run", "Tempo Run", "Intervals"), written as time: "1x30 min". Give them "byWeek": one prescription per week, exactly "weeks" entries, building week to week (about 10% more, a lighter week every 3-4 weeks, a taper in the last 1-2 weeks before a race). Put the pace or effort, and a distance if useful, in "notes".
- A race (marathon, half marathon, 5k, 10k...): one exercise every week must be named exactly "Long Run", building toward the race (a half marathon: about 100-120 min at the peak, 2-3 weeks out), and the last week is race week.
- Lifting days: 4-7 exercises, a main lift first, common gym names ("Romanian Deadlift", "Goblet Squat", "Lat Pulldown"). Lifts may also use "byWeek" when the goal is a skill (e.g. pull-up progressions); otherwise leave it out.
- An injury or pain they mention: no exercise that loads it hard (a sore knee: no deep squats, lunges, jumps or box step-ups; lean on hip hinges, glute bridges, hamstring work, upper body; a bad shoulder: no overhead pressing, dips or behind-the-neck work; use landmine press, neutral-grip and cable work). Keep cardio impact sensible for a sore knee. Say in "note" what was avoided and swapped, and when to stop and see a professional.
- Match their equipment. Every session, its warm-up and the long run included, fits in their time per session: Atlas shortens anything longer. If that time is short for their race, build the long run to it and say so in "note".
- "note" is plain words, written to them, no markdown.`;

/** `context`: what's known about a coach's client (lib/plan/client-context), sent after the settings. */
export function outlineUserMessage(prefs: Prefs, context?: string): string {
  const read = interpretGoal(prefs.goalText);
  return [
    `${context ? "What their coach typed" : "What they typed"}: "${(prefs.goalText ?? "").trim()}"`,
    `Days per week setting: ${prefs.daysPerWeek}`,
    `Experience: ${prefs.experience}`,
    `Equipment: ${prefs.equipment === "gym" ? "a full gym" : prefs.equipment === "dumbbells" ? "dumbbells at home" : "bodyweight only"}`,
    `Time per session: ${prefs.minutes} min`,
    ...(read.conditions.length > 0 ? [`Things to work around: ${read.conditions.join(", ")}`] : []),
    ...(context ? ["", context] : []),
  ].join("\n");
}

const Rx = z.string().trim().min(1).max(40);
const Outline = z.object({
  name: z.string().trim().min(1).max(80),
  weeks: z.number().int().min(4).max(16),
  note: z.string().trim().max(600).default(""),
  days: z
    .array(
      z.object({
        name: z.string().trim().min(1).max(60),
        exercises: z.array(z.object({ exercise: z.string().trim().min(2).max(80), prescription: Rx, byWeek: z.array(Rx).max(16).optional(), notes: z.string().trim().max(300).optional() })).min(1).max(12),
      })
    )
    .min(1)
    .max(7),
});
export type CustomOutline = z.infer<typeof Outline>;

/** The model's reply, read and checked: every prescription must be sets x reps the importer understands. */
export function readOutline(raw: string): CustomOutline | null {
  let json: unknown;
  try {
    const t = raw.replace(/^```(?:json)?\s*/i, "").replace(/\s*```\s*$/, "").trim();
    json = JSON.parse(t.slice(t.indexOf("{"), t.lastIndexOf("}") + 1));
  } catch {
    return null;
  }
  const parsed = Outline.safeParse(json);
  if (!parsed.success) return null;
  const o = parsed.data;
  for (const d of o.days) for (const e of d.exercises) for (const rx of [e.prescription, ...(e.byWeek ?? [])]) if (!parseSetsReps(rx, `${e.exercise} ${e.notes ?? ""}`)) return null;
  return { ...o, note: noteFits(o.note) };
}

const RACE = /\b(marathon|half[- ]?marathon|race|5k|10k|\d+\s?(k|km|mi|miles?))\b/i;
/** A race asked for, and no long run that builds past its first week: the outline is asked for again. */
export function missesLongRun(goalText: string | null | undefined, o: CustomOutline): boolean {
  if (!RACE.test(goalText ?? "")) return false;
  const long = o.days.flatMap((d) => d.exercises).find((e) => /long run/i.test(e.exercise));
  if (!long) return true;
  const mins = (long.byWeek ?? []).map((rx) => parseSetsReps(rx, long.exercise)?.repMin ?? 0);
  return mins.length < 2 || Math.max(...mins) <= mins[0];
}

/** A week note holds 400 characters: a longer one ends at its last whole sentence that fits. */
export function noteFits(note: string, max = 400): string {
  if (note.length <= max) return note;
  const cut = note.slice(0, max);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("! "), cut.lastIndexOf("? "));
  return end > 0 ? cut.slice(0, end + 1) : `${cut.slice(0, max - 1).trimEnd()}…`;
}

/** The outline as the importer reads a sheet: each exercise's prescription week by week (byWeek, padded with its last entry). */
export function outlineToGrid(o: CustomOutline): SheetGrid {
  return {
    programName: o.name,
    ...(o.note && { note: o.note }),
    days: o.days.map((d) => ({
      name: d.name,
      exercises: d.exercises.map((e) => {
        const by = e.byWeek && e.byWeek.length > 0 ? e.byWeek : [e.prescription];
        return { name: e.exercise, notes: e.notes, weeks: Array.from({ length: o.weeks }, (_, i) => ({ week: i + 1, setsReps: by[Math.min(i, by.length - 1)] })) };
      }),
    })),
  };
}

/** The week-1 line a guest sees when their goal isn't one Atlas builds without the AI. */
export const CLOSEST_FIT = "Atlas builds strength plans today. Here's the closest fit.";
