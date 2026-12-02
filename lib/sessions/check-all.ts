/**
 * "Check all": one tap ticks every unticked set of an exercise (or of the whole workout) with the
 * values on screen, and the same button un-ticks them again once everything is ticked. Each set goes
 * through exactly what a single tick does (optimistic, kept on the phone until the server confirms,
 * saved in set order), so offline works the same way. Pure apart from the storage passed in.
 */
import { addPending, pendingKey } from "./pending";

export type BulkMode = "check" | "uncheck";

/** What the exercise's button does: tick the rest, or (everything ticked) un-tick all. null when it has no sets. */
export function exerciseBulk(done: boolean[]): BulkMode | null {
  if (done.length === 0) return null;
  return done.every(Boolean) ? "uncheck" : "check";
}

/**
 * The sets a bulk tap changes, in set order. Ticking skips a set that can't be logged yet
 * (`loggable[i] === false`, for example no reps); un-ticking changes every ticked set.
 */
export function bulkIndices(done: boolean[], mode: BulkMode, loggable?: boolean[]): number[] {
  const out: number[] = [];
  done.forEach((d, i) => {
    if (mode === "check" ? !d && loggable?.[i] !== false : d) out.push(i);
  });
  return out;
}

/** The workout menu's entry: "Check all N sets" (N unticked), or "Uncheck all" once every set is ticked. */
export function workoutBulk(lists: boolean[][]): { mode: BulkMode; count: number } | null {
  const all = lists.flat();
  if (all.length === 0) return null;
  const unticked = all.filter((d) => !d).length;
  return unticked === 0 ? { mode: "uncheck", count: all.length } : { mode: "check", count: unticked };
}

export const checkAllText = (n: number) => `Check all ${n} ${n === 1 ? "set" : "sets"}?`;
export const uncheckAllText = (n: number) => `Uncheck all ${n} ${n === 1 ? "set" : "sets"}?`;
/** The confirm sheet's title for either direction. */
export const bulkConfirmText = (mode: BulkMode, n: number) => (mode === "check" ? checkAllText(n) : uncheckAllText(n));

/** Keep each set's tick on the phone until the server confirms it, in set order (what a single tick does). */
export function queueBulk(
  storage: Parameters<typeof addPending>[0],
  workoutId: string,
  entries: Array<{ aweId: string; setNumber: number; done: boolean; weight?: number | null; reps?: number | null; implements?: number | null; distanceM?: number | null; level?: number | null }>,
  now = Date.now()
) {
  entries.forEach((e, n) =>
    addPending(
      storage,
      workoutId,
      pendingKey(e.aweId, e.setNumber),
      { done: e.done, weight: e.weight, reps: e.reps, implements: e.implements, ...(e.distanceM !== undefined && { distanceM: e.distanceM }), ...(e.level !== undefined && { level: e.level }) },
      now + n
    )
  );
}

/** Set positions as words: [0, 1, 2] is "sets 1–3", [0, 2, 3] is "sets 1, 3–4", [1] is "set 2". */
export function setRanges(idx: number[]): string {
  const n = Array.from(new Set(idx)).sort((a, b) => a - b).map((i) => i + 1);
  const runs: string[] = [];
  for (let a = 0; a < n.length; ) {
    let b = a;
    while (n[b + 1] === n[b] + 1) b++;
    runs.push(a === b ? `${n[a]}` : `${n[a]}–${n[b]}`);
    a = b + 1;
  }
  return `${n.length === 1 ? "set" : "sets"} ${runs.join(", ")}`;
}

/** The one line shown when weighted sets were left unticked: the first exercise by name, the rest counted. */
export function missingWeightText(missing: Array<{ name: string; idx: number[] }>): string {
  const more = missing.length - 1;
  return `Enter a weight for ${missing[0].name} ${setRanges(missing[0].idx)}${more > 0 ? ` and ${more} more ${more === 1 ? "exercise" : "exercises"}` : ""} first`;
}

const WEIGHTED = /barbell|dumbbell|kettlebell|cable|machine|ez[- ]?bar|trap bar|hex bar|smith|\bplates?\b/i;

/**
 * Whether a blank weight is asked about before a tick. Only on a lift with a weight field (`loaded`), and only when
 * something says it takes a weight: one is prescribed, this client has logged it with one, or its name, equipment or
 * catalog tool names a barbell, dumbbell, kettlebell, cable or machine. A Bird Dog with equipment "other" is never asked.
 */
export function needsWeight(o: { loaded: boolean; name: string; equipment?: string | null; tool?: string | null; prescribedWeight: boolean; everWeighted: boolean }): boolean {
  if (!o.loaded) return false;
  return o.prescribedWeight || o.everWeighted || WEIGHTED.test(`${o.name} ${o.equipment ?? ""} ${o.tool ?? ""}`);
}

/**
 * A tick never saves a weighted lift with no weight (it would read back as bodyweight, and the next session's
 * target would be blank too). Of the sets about to be ticked, those on a lift that `needsWeight` whose weight is
 * `blank` are held back: listed in `held` and named in `message`; `groups` is what still ticks. BW, band sets and
 * lifts with no sign of a weight tick as before.
 */
export function missingWeight<E extends { name: string; needsWeight?: boolean }>(
  groups: Array<{ ex: E; idx: number[] }>,
  blank: (ex: E, i: number) => boolean
): { groups: Array<{ ex: E; idx: number[] }>; held: Array<{ ex: E; idx: number[] }>; message: string | null } {
  const held: Array<{ ex: E; idx: number[] }> = [];
  const rest = groups
    .map(({ ex, idx }) => {
      const out = ex.needsWeight ? idx.filter((i) => blank(ex, i)) : [];
      if (out.length) held.push({ ex, idx: out });
      return { ex, idx: out.length ? idx.filter((i) => !out.includes(i)) : idx };
    })
    .filter((g) => g.idx.length > 0);
  return { groups: rest, held, message: held.length ? missingWeightText(held.map((h) => ({ name: h.ex.name, idx: h.idx }))) : null };
}
