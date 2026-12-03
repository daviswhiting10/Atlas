import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import type { PlanOverview, WorkoutSummary } from "./overview";
import { weekHeading } from "./up-next";

const plan = (workouts: WorkoutSummary[]): PlanOverview => {
  const nextUp = workouts.find((w) => w.status === "PLANNED") ?? null;
  return {
    id: "p", name: "Build muscle", status: "ACTIVE", startDate: "2026-11-16", totalWeeks: 12, currentWeek: nextUp?.week ?? 12,
    generated: true, lighterWeeks: true, prefs: null, goalText: null, note: null, weekNotes: [],
    blocks: [{ name: "Foundation", weeks: 4, focus: "" }, { name: "Build", weeks: 4, focus: "" }, { name: "Peak", weeks: 4, focus: "" }],
    rationale: [], workouts, nextUp, done: workouts.filter((w) => w.status === "LOGGED").length, rx: {},
  };
};

describe("the week heading over the calendar", () => {
  const p = plan([]);
  it("names the week being shown, with its phase", () => {
    expect(weekHeading(p, { first: 1, last: 1 })).toBe("Week 1 of 12 · Foundation");
    expect(weekHeading(p, { first: 2, last: 2 })).toBe("Week 2 of 12 · Foundation");
    expect(weekHeading(p, { first: 5, last: 5 })).toBe("Week 5 of 12 · Build");
    expect(weekHeading(p, { first: 12, last: 12 })).toBe("Week 12 of 12 · Peak");
  });
  it("two plan weeks in one calendar week: both, and the phase only when one covers them", () => {
    expect(weekHeading(p, { first: 1, last: 2 })).toBe("Weeks 1–2 of 12 · Foundation");
    expect(weekHeading(p, { first: 4, last: 5 })).toBe("Weeks 4–5 of 12");
  });
  it("a plan with no phases (an AI outline, an import): the week only; nothing drawn: no heading", () => {
    expect(weekHeading({ blocks: [], totalWeeks: 12 }, { first: 2, last: 2 })).toBe("Week 2 of 12");
    expect(weekHeading(p, null)).toBeNull();
  });
});

describe("the Plan page", () => {
  it("names a week in one place only: the calendar's heading, which follows Prev and Next (no eyebrow of the current week)", () => {
    for (const f of ["../../app/(client)/plan/page.tsx", "../../components/demo/DemoPlanHome.tsx"]) {
      const src = readFileSync(new URL(f, import.meta.url), "utf8");
      expect(src, f).not.toContain("upNextView");
      expect(src, f).not.toContain("eyebrow");
    }
    const week = readFileSync(new URL("../../components/athlete/PlanWeek.tsx", import.meta.url), "utf8");
    expect(week).toContain("weekHeading({ blocks: plan.blocks, totalWeeks }, calendarWeek(plan, monday, today, timeZone))");
  });
  it("the Plan page has no ⋯ of its own; the header's ⋯ no longer carries Edit plan or Change goals", () => {
    const page = readFileSync(new URL("../../app/(client)/plan/page.tsx", import.meta.url), "utf8");
    expect(page).not.toContain("PlanMenu");
    expect(page).not.toMatch(/onDelete|deleteMyPlan/);
    expect(page).toMatch(/searchParams\?\.view === "edit" && !locked/);
    const header = readFileSync(new URL("../../components/nav/HeaderActions.tsx", import.meta.url), "utf8");
    expect(header).not.toContain("changeGoals");
  });


});

import { cueOf } from "./up-next";
describe("the coach's cue on the up-next card", () => {
  it("is the first sentence of the exercise note", () => {
    expect(cueOf("Pause a beat on the chest. Drive through the floor.")).toBe("Pause a beat on the chest.");
  });
  it("is nothing when there is no note", () => {
    expect(cueOf(null)).toBeNull();
    expect(cueOf("   ")).toBeNull();
  });
  it("keeps a single unpunctuated line, and shortens a long one", () => {
    expect(cueOf("Slow on the way down")).toBe("Slow on the way down");
    expect(cueOf("x".repeat(200))!.length).toBe(90);
  });
});
