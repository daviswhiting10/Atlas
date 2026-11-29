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
  entries: Array<{ aweId: string; setNumber: number; done: boolean; weight?: number | null; reps?: number | null; implements?: number | null }>,
  now = Date.now()
) {
  entries.forEach((e, n) =>
    addPending(storage, workoutId, pendingKey(e.aweId, e.setNumber), { done: e.done, weight: e.weight, reps: e.reps, implements: e.implements }, now + n)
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

/**
 * A tick never saves a weighted lift with no weight (it would read back as bodyweight, and the next session's
 * target would be blank too). Of the sets about to be ticked, those on a loaded lift whose weight is `blank` are
 * held back and named in `message`; `groups` is what still ticks. Bodyweight (BW or 0), band sets and unloaded
 * lifts (conditioning, mobility, timed) are not blank or not loaded, so they tick as before.
 */
export function missingWeight<E extends { name: string; loaded?: boolean }>(
  groups: Array<{ ex: E; idx: number[] }>,
  blank: (ex: E, i: number) => boolean
): { groups: Array<{ ex: E; idx: number[] }>; message: string | null } {
  const missing: Array<{ name: string; idx: number[] }> = [];
  const rest = groups
    .map(({ ex, idx }) => {
      const held = ex.loaded ? idx.filter((i) => blank(ex, i)) : [];
      if (held.length) missing.push({ name: ex.name, idx: held });
      return { ex, idx: held.length ? idx.filter((i) => !held.includes(i)) : idx };
    })
    .filter((g) => g.idx.length > 0);
  return { groups: rest, message: missing.length ? missingWeightText(missing) : null };
}
