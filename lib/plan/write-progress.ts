/**
 * What the screen says while a plan is being written (15 to 50 seconds, up to about a minute with a retry): steps that
 * follow the clock, so a long wait never looks stuck. Pure: the caller passes the seconds since it started.
 */
export type WriteStep = { label: string; state: "done" | "now" | "next" };

const STEPS = ["Reading their goal and notes", "Writing the plan", "Opening the draft"] as const;

/** The three steps, and a longer-wait line once it passes about 35 seconds. */
export function writeSteps(elapsedSec: number): { steps: WriteStep[]; note: string | null } {
  const at = elapsedSec < 3 ? 0 : 1; // reading takes a moment; writing is the long part; opening happens on arrival
  const steps = STEPS.map((label, i): WriteStep => ({ label, state: i < at ? "done" : i === at ? "now" : "next" }));
  const note = elapsedSec >= 35 ? "Still writing. A longer plan can take up to a minute." : elapsedSec >= 8 ? "About 20 seconds." : null;
  return { steps, note };
}
