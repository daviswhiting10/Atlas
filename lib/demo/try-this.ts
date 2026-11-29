/**
 * The "Try this" strip on /demo: five things to try, ticked as they are done. Pure state and wording; the card is
 * components/demo/TryThis.tsx, and the state lives in DemoShell so it survives moving between /demo pages.
 * Kept for the visit only: sessionStorage (in try/catch), never a cookie (/demo promises none).
 */

export type TryId = "set" | "finish" | "progress" | "plan" | "coach";

/** The sample workout on the demo Today (lib/demo/sample: week 20's Upper A). */
export const DEMO_WORKOUT_HREF = "/demo/workouts/demo-w20-ua";

/** In the order they are shown. `href`: where the line goes; the coach line starts the demo-coach flow instead. */
export const TRY_STEPS: ReadonlyArray<{ id: TryId; label: string; href: string | null }> = [
  { id: "set", label: "Log a set", href: DEMO_WORKOUT_HREF },
  { id: "finish", label: "Finish the workout", href: DEMO_WORKOUT_HREF },
  { id: "progress", label: "Open Progress", href: "/demo/progress" },
  { id: "plan", label: "Open Plan", href: "/demo/plan" },
  { id: "coach", label: "See the coach view", href: null },
];

export type TryState = { done: TryId[]; dismissed: boolean };
export const EMPTY: TryState = { done: [], dismissed: false };
export const STORAGE_KEY = "atlas-demo-try";

export const tick = (s: TryState, id: TryId): TryState => (s.done.includes(id) ? s : { ...s, done: [...s.done, id] });
export const allDone = (s: TryState): boolean => TRY_STEPS.every((t) => s.done.includes(t.id));
/** Ticks are cleared when the demo is reset (the sample is back to where it began); a dismissal stays. */
export const reset = (s: TryState): TryState => ({ ...s, done: [] });

/** Arrival ticks: being on /demo/progress or /demo/plan counts. */
export function arrivalTick(pathname: string): TryId | null {
  if (pathname === "/demo/progress" || pathname.startsWith("/demo/progress/")) return "progress";
  if (pathname === "/demo/plan" || pathname.startsWith("/demo/plan/")) return "plan";
  return null;
}

type Store = Pick<Storage, "getItem" | "setItem">;

export function load(store: Store): TryState {
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return EMPTY;
    const v = JSON.parse(raw) as Partial<TryState>;
    const ids = new Set(TRY_STEPS.map((t) => t.id));
    return { done: (Array.isArray(v.done) ? v.done : []).filter((d): d is TryId => ids.has(d as TryId)), dismissed: v.dismissed === true };
  } catch {
    return EMPTY;
  }
}

export function save(store: Store, s: TryState): void {
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(s));
  } catch {
    /* private mode or blocked storage: the strip still works for this page view */
  }
}
