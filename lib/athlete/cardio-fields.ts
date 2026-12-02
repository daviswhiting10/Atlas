/**
 * What the logger's cardio fields show and read: time (seconds), distance (stored in metres), level or incline, and the
 * "Last time" line. Pure: no I/O. Time uses lib/sessions/duration; distance units use lib/cardio.
 */
import { METRES_PER_MILE } from "@/lib/cardio";
import { formatClock } from "@/lib/sessions/duration";

/** miles or kilometres (the switch, like QuickCardioSheet), or metres for a rower or ski erg. */
export type DistUnit = "mi" | "km" | "m";
export type LevelLabel = "Level" | "Incline";

/** What the data side says about a cardio exercise (LoggerExercise.cardio). */
export type CardioInfo = { activity: "RUN" | "WALK" | "OTHER" | null; machine: boolean; levelLabel: LevelLabel | null };

/** The values of one cardio set. All optional except that a tick needs a time. */
export type CardioSetValues = { seconds: number | null; distanceM: number | null; level: number | null };

/** What the previous session had (LoggerExercise.last.sets[i], and the exercise's note). */
export type CardioLast = { seconds: number | null; distanceM: number | null; level: number | null; note: string | null } | null;

/**
 * The unit a distance starts in: metres on a rower or ski erg, miles otherwise (the km switch is on the field). Takes the
 * exercise's name or slug ("Concept 2 Rower", "ski-erg"): most cardio machines are a coach's own exercise, with no slug.
 */
export function defaultDistanceUnit(nameOrSlug: string | null | undefined): DistUnit {
  const s = (nameOrSlug ?? "").toLowerCase().replace(/[^a-z0-9]+/g, "-");
  return /(^|-)(rower|rowing|row-erg|ski-?erg|skierg|erg)(-|$)/.test(s) ? "m" : "mi";
}

/** metres -> the number to show: "3.1" (mi, km: one decimal, never "3.0"), "2000" (m). Empty for none. */
export function formatDistance(metres: number | null | undefined, unit: DistUnit): string {
  if (metres == null || !Number.isFinite(metres) || metres <= 0) return "";
  if (unit === "m") return String(Math.round(metres));
  const v = metres / (unit === "km" ? 1000 : METRES_PER_MILE);
  const s = (Math.round(v * 10) / 10).toFixed(1);
  return s.endsWith(".0") ? s.slice(0, -2) : s;
}

/** What was typed -> metres (whole metres), or null when empty or not a sensible number (0 to 1000 mi, km or 100000 m). */
export function parseDistance(text: string, unit: DistUnit): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "" || !/^\d*\.?\d+$/.test(t)) return null;
  const n = Number(t);
  if (!Number.isFinite(n) || n <= 0) return null;
  const metres = unit === "m" ? n : n * (unit === "km" ? 1000 : METRES_PER_MILE);
  return metres > 1_600_000 ? null : Math.round(metres);
}

/** A level or incline as text: 8 -> "8", 2.5 -> "2.5". */
export const levelNumber = (v: number | null | undefined): string => (v == null || !Number.isFinite(v) ? "" : String(Math.round(v * 10) / 10));

/** What was typed -> a level (0 to 99, one decimal), or null. */
export function parseLevel(text: string): number | null {
  const t = text.trim().replace(",", ".");
  if (t === "" || !/^\d{1,2}(\.\d)?$/.test(t)) return null;
  return Number(t);
}

/** "20:00 · 3.1 mi · Level 8": the previous session's values (what is there; nothing for the rest). */
export function lastValues(last: CardioLast, unit: DistUnit, levelLabel: LevelLabel | null): string {
  if (!last) return "";
  return [
    last.seconds != null && last.seconds > 0 ? formatClock(last.seconds) : null,
    last.distanceM != null && last.distanceM > 0 ? `${formatDistance(last.distanceM, unit)} ${unit}` : null,
    last.level != null && levelLabel ? `${levelLabel} ${levelNumber(last.level)}` : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
