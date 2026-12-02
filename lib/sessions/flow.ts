/**
 * The logger moves on by itself: when an exercise's last set is logged it goes to the next
 * exercise with sets still to do. A session never finishes by itself: only the Finish button does.
 *
 * Pure: no I/O.
 */

/** Every set of every exercise is logged (and there's at least one set). */
export function allDone(exercises: boolean[][]): boolean {
  return exercises.some((sets) => sets.length > 0) && exercises.every((sets) => sets.every(Boolean));
}

/**
 * The exercise to go to once `from` is finished: the next one after it with a set still to
 * log, or failing that the first one before it (something skipped earlier). null when every
 * exercise is done.
 */
export function nextOpen(done: boolean[], from: number): number | null {
  for (let i = from + 1; i < done.length; i++) if (!done[i]) return i;
  for (let i = 0; i < from && i < done.length; i++) if (!done[i]) return i;
  return null;
}

/**
 * The set the logger opens on: the first one not done, in the session's own order (as the athlete arranged it). `groups`
 * are the exercises in that order, an exercise on its own as a group of one and a superset's exercises together. A superset
 * goes round by set number (1A set 2, then 1B set 2, then 1A set 3), the way it is done. Each `done` lists an exercise's
 * sets in order (set 1 first). Null when every set is done.
 */
export function firstUndone(groups: Array<Array<{ id: string; done: boolean[] }>>): { id: string; setNumber: number } | null {
  for (const g of groups) {
    const longest = g.reduce((m, e) => Math.max(m, e.done.length), 0);
    for (let i = 0; i < longest; i++) {
      const hit = g.find((e) => i < e.done.length && !e.done[i]);
      if (hit) return { id: hit.id, setNumber: i + 1 };
    }
  }
  return null;
}
