/**
 * Ticks the server hasn't confirmed yet, kept on the phone. A tap shows at once and its save
 * follows behind; if the page reloads (or the app is closed) before the save lands, the tick is
 * put back on the screen and sent again, so it never reverts. Saves are idempotent (a set is
 * found by its exercise and set number), so sending it twice can't log it twice.
 *
 * Keyed by workout, then `${aweId}:${setNumber}`. Cleared when the server confirms that very
 * state, and when a failed save rolls the set back (the coach is told to tap again).
 *
 * Pure apart from the storage passed in.
 */

export const PENDING_KEY = "atlas.pendingSets.v1";
/** Older than this, a pending tick is forgotten (an abandoned session). */
export const PENDING_MAX_MS = 12 * 60 * 60_000;

/**
 * `implements`: a dumbbell or kettlebell set's bells (2 = per hand), sent again with the tick. `distanceM` and `level`: a
 * cardio set's distance (metres) and its machine's level or incline. `note`: the exercise's note, on the note entry
 * (`noteKey`), which is kept here from the moment it is typed until a save of one of the exercise's sets carries it.
 */
export type PendingTick = {
  done: boolean;
  at: number;
  weight?: number | null;
  reps?: number | null;
  implements?: number | null;
  distanceM?: number | null;
  level?: number | null;
  note?: string;
  /** Values typed into a cardio set not ticked yet: put back on the screen after a reload, never sent (a tick replaces it). */
  draft?: boolean;
};
type All = Record<string, Record<string, PendingTick>>;
type Storage = Pick<globalThis.Storage, "getItem" | "setItem">;

function read(storage: Storage | null | undefined): All {
  try {
    const raw = storage?.getItem(PENDING_KEY);
    const all = raw ? (JSON.parse(raw) as All) : {};
    return all && typeof all === "object" ? all : {};
  } catch {
    return {};
  }
}

function write(storage: Storage | null | undefined, all: All) {
  try {
    storage?.setItem(PENDING_KEY, JSON.stringify(all));
  } catch {
    // Private mode or full storage: ticks still save, they just can't survive a reload mid-save.
  }
}

export const pendingKey = (aweId: string, setNumber: number) => `${aweId}:${setNumber}`;

/** The exercise's note, typed on the phone and not confirmed yet. Not a set: a reload's resend skips it (no set number). */
export const noteKey = (aweId: string) => `${aweId}:note`;

/** A note typed: kept until the server has it (`clearPendingNote`). It never saves on its own: it goes with a set's save. */
export function setPendingNote(storage: Storage | null | undefined, workoutId: string, aweId: string, note: string, now = Date.now()) {
  addPending(storage, workoutId, noteKey(aweId), { done: false, note }, now);
}

/** The server has this note: forget it, unless a newer one was typed meanwhile. */
export function clearPendingNote(storage: Storage | null | undefined, workoutId: string, aweId: string, note: string) {
  const all = read(storage);
  if (all[workoutId]?.[noteKey(aweId)]?.note !== note) return;
  delete all[workoutId][noteKey(aweId)];
  if (Object.keys(all[workoutId]).length === 0) delete all[workoutId];
  write(storage, all);
}

/** This workout's unconfirmed notes, by exercise (aweId). */
export function pendingNotes(storage: Storage | null | undefined, workoutId: string, now = Date.now()): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, t] of Object.entries(readPending(storage, workoutId, now))) {
    if (key.endsWith(":note") && typeof t.note === "string") out[key.slice(0, -":note".length)] = t.note;
  }
  return out;
}

/** An exercise's drafts (values typed into sets not ticked): forgotten when its sets are renumbered (a set deleted). */
export function clearDrafts(storage: Storage | null | undefined, workoutId: string, aweId: string) {
  const all = read(storage);
  const mine = all[workoutId];
  if (!mine) return;
  for (const [k, t] of Object.entries(mine)) if (t.draft && k.startsWith(`${aweId}:`)) delete mine[k];
  if (Object.keys(mine).length === 0) delete all[workoutId];
  write(storage, all);
}

/** A tick kept on the phone that says something the screen's set doesn't (a value edited after the tick, not saved yet). */
export function tickDiffers(tick: PendingTick, s: { weight: number | null; reps: number | null; implements?: number | null; distanceM?: number | null; level?: number | null }): boolean {
  const differs = <K extends "weight" | "reps" | "implements" | "distanceM" | "level">(k: K) => tick[k] !== undefined && (tick[k] ?? null) !== (s[k] ?? null);
  return differs("weight") || differs("reps") || differs("implements") || differs("distanceM") || differs("level");
}

/** A tap: this set should end up `done` (with these values, when the screen may not have them after a reload). */
export function addPending(storage: Storage | null | undefined, workoutId: string, key: string, tick: Omit<PendingTick, "at">, now = Date.now()) {
  const all = read(storage);
  all[workoutId] = { ...(all[workoutId] ?? {}), [key]: { ...tick, at: now } };
  write(storage, all);
}

/** The server has `done` for this set (or the tap was given up): forget it, unless a newer tap wants something else. */
export function clearPending(storage: Storage | null | undefined, workoutId: string, key: string, done?: boolean) {
  const all = read(storage);
  const cur = all[workoutId]?.[key];
  if (!cur || (done !== undefined && cur.done !== done)) return;
  delete all[workoutId][key];
  if (Object.keys(all[workoutId]).length === 0) delete all[workoutId];
  write(storage, all);
}

/** This workout's unconfirmed ticks, dropping any too old to trust. */
export function readPending(storage: Storage | null | undefined, workoutId: string, now = Date.now()): Record<string, PendingTick> {
  const all = read(storage);
  const mine = all[workoutId] ?? {};
  const fresh = Object.fromEntries(Object.entries(mine).filter(([, t]) => now - t.at < PENDING_MAX_MS));
  if (Object.keys(fresh).length !== Object.keys(mine).length) {
    if (Object.keys(fresh).length) all[workoutId] = fresh;
    else delete all[workoutId];
    write(storage, all);
  }
  return fresh;
}

/**
 * The server answered with nothing usable: a 5xx (a database blip, a restart) or a timeout, where a refusal would have
 * come back as an error. Temporary: the tick stays, and the save is sent again.
 */
export class NoAnswer extends Error {
  constructor() {
    super("No answer from the server");
  }
}

/**
 * A save that failed for want of a connection (offline, or the request never got an answer),
 * as opposed to the server refusing it. The first keeps the tick and retries when the
 * connection is back; only the second rolls the set back.
 */
export function isNetworkError(e: unknown, online: boolean | undefined = typeof navigator === "undefined" ? undefined : navigator.onLine): boolean {
  if (online === false) return true;
  if (e instanceof NoAnswer) return true;
  return e instanceof TypeError && /fetch|network|load failed|internet/i.test(e.message);
}

type GrowableSet = { setNumber: number; weight: number | null; reps: number | null; done: boolean; setLogId: string | null; implements: number | null };

/**
 * An exercise's sets grown to `setNumber`, the way Add set grows them (each new set starts as a copy of the one before
 * it, not done and not saved). For a tick kept on the phone for a set that was added there: after a reload the page's list
 * stops before it, and without this the tick would never be shown or sent. A list already that long is returned as it is.
 */
export function growTo<T extends GrowableSet>(list: T[], setNumber: number, empty: { reps: number | null; implements: number | null }): T[] {
  if (setNumber <= list.length) return list;
  const out = [...list];
  while (out.length < setNumber) {
    const last = out[out.length - 1];
    out.push({ setNumber: out.length + 1, weight: last?.weight ?? null, reps: last?.reps ?? empty.reps, done: false, setLogId: null, implements: last ? last.implements : empty.implements } as T);
  }
  return out;
}
