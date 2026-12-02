import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { planSchedule, type ScheduledWorkout } from "./schedule";
import { switchChoices } from "./switch";

const NY = "America/New_York";
const TODAY = "2026-11-30";
type W = ScheduledWorkout & { name: string; deload: boolean; estMinutes: number; exercises: unknown[] };
const w = (id: string, week: number, order: number, date: string, over: Partial<W> = {}): W => ({ id, name: id, week, order, date, status: "PLANNED", deload: week === 4, estMinutes: 40 + order, exercises: [1, 2, 3], ...over });

/** Two weeks of three, the first two of week 1 done, the plan two days behind. */
const plan = (): W[] => [
  w("1-1", 1, 1, "2026-11-23", { status: "LOGGED", sessionAt: "2026-11-23T15:00:00Z" }),
  w("1-2", 1, 2, "2026-11-25", { status: "LOGGED", sessionAt: "2026-11-25T15:00:00Z" }),
  w("1-3", 1, 3, "2026-11-28"),
  w("2-1", 2, 4, "2026-11-30"),
  w("2-2", 2, 5, "2026-12-02", { status: "SKIPPED" }),
  w("2-3", 2, 6, "2026-12-04", { draftAt: "2026-11-27T20:00:00Z" }),
];
const choose = (l: W[]) => switchChoices(l, planSchedule(l, TODAY, NY));

describe("Do a different workout: the plan's other workouts still to do", () => {
  it("every PLANNED workout except up next, in plan order; done and skipped ones are left out", () => {
    expect(choose(plan()).map((c) => c.id)).toEqual(["2-1", "2-3"]);
  });
  it("each on the day the day rule draws it, not its stored date", () => {
    // Up next (1-3, dated 11/28) is overdue and sits on today: everything after moves by the same two days.
    const s = planSchedule(plan(), TODAY, NY);
    expect(s.dayOf.get("1-3")).toBe(TODAY);
    expect(choose(plan()).map((c) => [c.id, c.drawnDay])).toEqual([
      ["2-1", "2026-12-02"],
      ["2-3", "2026-12-06"],
    ]);
  });
  it("carries its week, its day in the week, the lighter week, the exercise count, the minutes and an unfinished start", () => {
    const [a, b] = choose(plan());
    expect(a).toMatchObject({ week: 2, day: 1, deload: false, exerciseCount: 3, estMinutes: 44, unfinishedOn: null });
    expect(b).toMatchObject({ week: 2, day: 3, unfinishedOn: "2026-11-27" });
  });
  it("an imported plan (each week numbered from 1) is in week-then-day order", () => {
    const l = [w("b1", 2, 1, "2026-12-01"), w("a2", 1, 2, "2026-11-26"), w("a1", 1, 1, "2026-11-24"), w("b2", 2, 2, "2026-12-03")];
    expect(choose(l).map((c) => `${c.id}:${c.day}`)).toEqual(["a2:2", "b1:1", "b2:2"]);
  });
  it("nothing left but up next, or a finished plan: no choices (the link isn't shown)", () => {
    expect(choose([w("only", 1, 1, TODAY)])).toEqual([]);
    expect(choose([w("done", 1, 1, TODAY, { status: "LOGGED", sessionAt: "2026-11-30T15:00:00Z" })])).toEqual([]);
  });
  it("Today shows it only where logging is (not the demo), as links to the existing logger route", () => {
    const today = readFileSync(new URL("../../components/athlete/TodayScreen.tsx", import.meta.url), "utf8");
    expect(today).toContain("plan && schedule && log");
    expect(today).toContain("href: `${base}/workouts/${c.id}`");
    expect(today).toContain("switchRows={switchRows}");
    // No new loader or action: it reads the plan the page already has.
    expect(readFileSync(new URL("./switch.ts", import.meta.url), "utf8")).not.toMatch(/prisma|"use server"|fetch\(/);
  });
});
