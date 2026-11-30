import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

describe("All N weeks answers the tap at once", () => {
  const plan = readFileSync(new URL("../../components/athlete/PlanWeek.tsx", import.meta.url), "utf8");
  it("is a PendingLink (the plan is read again on the server: about half a second)", () => {
    expect(plan).toContain('<PendingLink href={`${base}/plan?view=all`} pending="Loading all weeks…"');
  });
});
