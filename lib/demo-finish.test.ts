import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

// The logger's saves go through `actions` so the demo can pass in-memory stand-ins. Finishing called the real server
// action directly, so Finish in /demo hit the server and failed (500).
describe("the athlete logger finishes through its actions (the demo's stand-ins)", () => {
  const s = readFileSync(new URL("../components/athlete/WorkoutLogger.tsx", import.meta.url), "utf8");
  it("Finish calls actions.finishWorkout, never the server action directly", () => {
    expect(s).toContain("actions.finishWorkout({ assignedWorkoutId: data.id");
    // The only bare finishWorkout reference besides the import and the type is the REAL_ACTIONS default.
    const bare = s.split("\n").filter((l) => /(^|[^.\w])finishWorkout\(/.test(l));
    expect(bare).toEqual([]);
  });
});
