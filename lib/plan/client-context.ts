/**
 * What a coach's plan request knows about the client, written for the AI (lib/plan/custom-plan writeOutline): the goal,
 * things to work around, the coach's latest intake note and the lifts they already log. Pure: no I/O. The facts are read
 * by lib/plan/client-facts.ts.
 *
 * Privacy: the client's name, email, phone and date of birth are never sent. Their first and last name inside any text
 * becomes "the client"; emails and phone numbers are removed.
 */
import { interpretGoal, type Condition } from "./goal";
import type { Equipment } from "./catalog";
import type { DaysPerWeek, Prefs } from "./generator";

/** The whole block, at most. */
export const CONTEXT_MAX = 3000;
/** The coach's intake note, at most. */
export const NOTE_MAX = 1500;
/** Exercises from their history, at most. */
export const HISTORY_LINES = 12;
/** The prompt box holds this much. */
export const PROMPT_MAX = 2000;

/** The system line added when the client's history is sent. */
export const HISTORY_RULE = "- When the exercises they already log are listed, prefer those names where they fit the goal and anything to work around, so their history carries on.";

export type LoggedLift = { name: string; sessions: number; last: { weight: number | null; reps: number | null; distanceM: number | null } | null };

export type ClientFacts = {
  /** The client's full name: only used to take it out of the text. */
  fullName: string;
  /** ClientProfile.primaryGoal ("weight_loss", "hypertrophy", ...). */
  primaryGoal: string | null;
  /** Their own plan's settings (goalTargets.athlete.prefs), when they ever made one. */
  athletePrefs: Partial<Prefs> | null;
  /** The coach's latest intake note. */
  intakeNote: string | null;
  /** Red flags from an intake form ("Left knee meniscus tear"). */
  redFlags: string[];
  /** Most-logged first. */
  history: LoggedLift[];
};

const GOAL_LABELS: Record<string, string> = {
  weight_loss: "Weight loss",
  hypertrophy: "Muscle gain",
  performance: "Strength and performance",
  pain_mgmt: "Pain management",
  general: "General fitness",
};

/** The client's goal in words, or null. */
export function goalLabel(primaryGoal: string | null | undefined): string | null {
  const g = primaryGoal?.trim();
  if (!g) return null;
  return GOAL_LABELS[g] ?? g.replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase());
}

const EMAIL = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;
/** A run of digits, spaces and phone punctuation; it is a phone number when it holds 9 or more digits. */
const PHONE_LIKE = /\+?\(?\d[\d\s().-]{7,}\d/g;
/** Letters and digits, accented letters included: a name is replaced only as a whole word. */
const WORD = "A-Za-z0-9\\u00C0-\\u024F";
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Text with the client's name, any email and any phone number taken out. */
export function scrubPersonal(text: string, fullName: string): string {
  let out = text.replace(EMAIL, "[email]").replace(PHONE_LIKE, (m) => (m.replace(/\D/g, "").length >= 9 ? "[phone]" : m));
  const full = fullName.trim().replace(/\s+/g, " ");
  const parts = full.split(" ").filter((p) => p.replace(/[^A-Za-z\u00C0-\u024F]/g, "").length >= 2);
  // The full name first, so "Sam Lee" becomes "the client", not "the client the client".
  for (const n of [full, ...parts].filter(Boolean)) {
    out = out.replace(new RegExp(`(?<![${WORD}])${escape(n)}(?![${WORD}])`, "gi"), "the client");
  }
  return out;
}

const NUMBER_WORDS: Record<string, DaysPerWeek> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7 };
const N = "([1-7]|one|two|three|four|five|six|seven)";
const DAYS_PATTERNS = [
  // "4 days a week", "4x a week", "4x/week", "four times per week", "3 sessions a week"
  new RegExp(`\\b${N}\\s*(?:x|×|days?|times|sessions?|workouts?)\\s*(?:a|per|each|\\/|every)?\\s*(?:week|wk)\\b`, "i"),
  // "4-day split", "a 3 day program"
  new RegExp(`\\b${N}[- ]day\\s+(?:split|program|plan|routine|week|schedule)\\b`, "i"),
];

/** Days per week written in the text, or null. */
export function daysFromText(text: string | null | undefined): DaysPerWeek | null {
  for (const re of DAYS_PATTERNS) {
    const m = (text ?? "").match(re);
    if (!m) continue;
    const v = m[1].toLowerCase();
    return NUMBER_WORDS[v] ?? (Number(v) as DaysPerWeek);
  }
  return null;
}

/** Equipment the text says they have, or null. */
export function equipmentFromText(text: string | null | undefined): Equipment | null {
  const t = text ?? "";
  if (/\b(no equipment|body ?weight only|no gym|without (a )?gym|calisthenics only)\b/i.test(t)) return "bodyweight";
  if (/\b(home gym|at home|from home|dumbbells? only|only (have )?dumbbells?|home workouts?)\b/i.test(t)) return "dumbbells";
  return null;
}

const CONDITION_WORDS: Record<Condition, string> = { knee: "knee pain", lower_back: "lower back", shoulder: "shoulder", post_rehab: "coming back from rehab" };

function liftLine(l: LoggedLift): string {
  const s = `${l.sessions} session${l.sessions === 1 ? "" : "s"}`;
  const last = l.last;
  const load = !last ? "" : last.weight != null && last.weight > 0 ? `${last.weight} lb${last.reps ? ` x ${last.reps}` : ""}` : last.distanceM ? `${(last.distanceM / 1000).toFixed(1)} km` : last.reps ? `${last.reps} reps` : "";
  return `- ${l.name}: ${s}${load ? `, last ${load}` : ""}`;
}

const squash = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();

/**
 * The block sent with a coach's request, and the days and equipment to plan for. Days: the prompt, else the intake
 * note, else their own plan's setting, else 3. Equipment: the words, else their own plan's setting, else a full gym.
 */
export function clientContext(prompt: string, facts: ClientFacts): { text: string; daysPerWeek: DaysPerWeek; equipment: Equipment } {
  const clean = (s: string) => scrubPersonal(s, facts.fullName);
  const note = facts.intakeNote?.trim() ? clean(facts.intakeNote.trim()).slice(0, NOTE_MAX) : null;
  const daysPerWeek = daysFromText(prompt) ?? daysFromText(note) ?? (facts.athletePrefs?.daysPerWeek as DaysPerWeek | undefined) ?? 3;
  const equipment = equipmentFromText(prompt) ?? equipmentFromText(note) ?? (facts.athletePrefs?.equipment as Equipment | undefined) ?? "gym";

  // The note goes once: not when the prompt already holds it (intake's "Write one for me" builds the prompt from it).
  const p = squash(clean(prompt));
  const inPrompt = note != null && (p.includes(squash(note)) || p.includes(squash(note).slice(0, 120)));

  // What the prompt already says is sent with it (outlineUserMessage); only the rest goes here.
  const fromPrompt = new Set(interpretGoal(prompt).conditions);
  const fromNote = note ? interpretGoal(note).conditions.filter((c) => !fromPrompt.has(c)) : [];
  const around = [...fromNote.map((c) => CONDITION_WORDS[c]), ...facts.redFlags.slice(0, 5).map((f) => clean(f).slice(0, 120))];

  const goal = goalLabel(facts.primaryGoal);
  const lines = [
    "About the client (from the coach's records):",
    ...(goal ? [`Goal: ${goal}`] : []),
    ...(around.length > 0 ? [`Things to work around (from intake): ${around.join("; ")}`] : []),
    ...(note && !inPrompt ? [`Coach's intake note: "${note}"`] : []),
    ...(facts.history.length > 0
      ? ["Exercises they already log (last 180 days; sessions, last set):", ...facts.history.slice(0, HISTORY_LINES).map(liftLine)]
      : ["No training history logged yet."]),
  ];
  // Capped: the last lines go first (history), never a cut line.
  while (lines.join("\n").length > CONTEXT_MAX && lines.length > 1) lines.pop();
  return { text: lines.join("\n"), daysPerWeek, equipment };
}

/** Intake's "Write one for me": the prompt shown, editable, before generating. */
export function intakePrompt(goal: string | null | undefined, notes: string | null | undefined): string {
  const g = goal?.trim().replace(/\.$/, "");
  const n = (notes ?? "").replace(/\s+\n/g, "\n").trim();
  const text = [g ? `${g}.` : "", n].filter(Boolean).join(" ");
  if (text.length <= PROMPT_MAX) return text;
  const cut = text.slice(0, PROMPT_MAX);
  const end = Math.max(cut.lastIndexOf(". "), cut.lastIndexOf("\n"));
  return (end > PROMPT_MAX / 2 ? cut.slice(0, end + 1) : cut).trim();
}
