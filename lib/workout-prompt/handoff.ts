/**
 * Edit: the parsed workout goes to the QuickLog screen (/workouts/new?from=prompt) through sessionStorage, read once. Nothing
 * is saved on the way; closing the tab drops it. Pure apart from the storage passed in.
 */
import type { ParsedWorkout } from "./types";

export const HANDOFF_KEY = "atlas:prompt-workout";
export const HANDOFF_URL = "/workouts/new?from=prompt";

type Store = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function saveForEdit(w: ParsedWorkout, store: Store): void {
  store.setItem(HANDOFF_KEY, JSON.stringify(w));
}

/** The waiting workout, taken out of the store (so a reload doesn't bring it back); null when there is none or it is not one. */
export function takeForEdit(store: Store): ParsedWorkout | null {
  const raw = store.getItem(HANDOFF_KEY);
  if (!raw) return null;
  store.removeItem(HANDOFF_KEY);
  try {
    const w = JSON.parse(raw) as ParsedWorkout;
    return w && typeof w.title === "string" && Array.isArray(w.exercises) ? w : null;
  } catch {
    return null;
  }
}
