import { describe, expect, it } from "vitest";
import { isCustomGoal, missesLongRun, noteFits, outlineToGrid, outlineUserMessage, readOutline } from "./custom-goal";
import { DEFAULT_PREFS } from "./generator";
import { parseSetsReps, planFromGrid } from "@/lib/programs/sheet-plan";

describe("isCustomGoal: which goals go to the AI outline", () => {
  it.each([
    "first half marathon in 12 weeks plus 2 lifting days, left knee sore",
    "get my first pull-up",
    "train 3 days around a bad shoulder",
    "lose fat and run a 5k",
    "get ready for soccer season",
    "10 km under 50 minutes",
  ])("custom: %s", (t) => expect(isCustomGoal(t)).toBe(true));

  it.each([
    "",
    "   ",
    undefined,
    null,
    "Build bigger glutes and legs, but my knees are a bit dodgy",
    "build muscle",
    "lose fat",
    "get stronger, bench 225",
    "stay healthy and consistent",
    "bad shoulder",
    "bigger chest, more pull-ups",
  ])("built-in: %s", (t) => expect(isCustomGoal(t)).toBe(false));
});

const reply = JSON.stringify({
  name: "Half marathon + 2 lifts",
  weeks: 6,
  note: "No deep squats or lunges for the knee.",
  days: [
    { name: "Easy run", exercises: [{ exercise: "Easy Run", prescription: "1x30 min", byWeek: ["1x30 min", "1x33 min", "1x36 min", "1x30 min"], notes: "conversational" }] },
    { name: "Lift A", exercises: [{ exercise: "Romanian Deadlift", prescription: "3x8-10" }, { exercise: "Glute Bridge", prescription: "3x12" }] },
  ],
});

describe("readOutline / outlineToGrid", () => {
  it("reads a fenced reply and builds each week's prescription, padding byWeek with its last entry", () => {
    const o = readOutline("```json\n" + reply + "\n```");
    expect(o?.weeks).toBe(6);
    const grid = outlineToGrid(o!);
    expect(grid.note).toBe("No deep squats or lunges for the knee.");
    expect(grid.days[0].exercises[0].weeks.map((w) => w.setsReps)).toEqual(["1x30 min", "1x33 min", "1x36 min", "1x30 min", "1x30 min", "1x30 min"]);
    expect(grid.days[1].exercises[0].weeks.every((w) => w.setsReps === "3x8-10")).toBe(true);
    const plan = planFromGrid(grid);
    expect(plan.weeks).toHaveLength(6);
    expect(plan.weeks[1].days[0].entries[0].rx).toMatchObject({ unit: "secs", repMin: 33 * 60 });
  });

  it("refuses junk and prescriptions the importer can't read", () => {
    expect(readOutline("sorry, I can't")).toBeNull();
    expect(readOutline(JSON.stringify({ name: "x", weeks: 6, days: [{ name: "d", exercises: [{ exercise: "Easy Run", prescription: "go run" }] }] }))).toBeNull();
    expect(readOutline(JSON.stringify({ name: "x", weeks: 40, days: [] }))).toBeNull();
  });

  it("tells the AI what was typed and the settings", () => {
    const m = outlineUserMessage({ ...DEFAULT_PREFS, goalText: "train 3 days around a bad shoulder" });
    expect(m).toContain('"train 3 days around a bad shoulder"');
    expect(m).toContain("shoulder");
    expect(m).toContain("Days per week setting: 4");
  });
});

describe("noteFits", () => {
  it("keeps a short note and ends a long one at a whole sentence", () => {
    expect(noteFits("Short.")).toBe("Short.");
    const long = `${"a".repeat(300)}. ${"b".repeat(200)}.`;
    expect(noteFits(long)).toBe(`${"a".repeat(300)}.`);
    expect(noteFits("x".repeat(500)).length).toBe(400);
  });
});

describe("a long run longer than an hour", () => {
  it("keeps its minutes (up to the logger's 4 hours)", () => {
    expect(parseSetsReps("1x110 min", "Long Run")).toMatchObject({ unit: "secs", repMin: 110 * 60 });
    expect(parseSetsReps("1x300 min", "Long Run")).toMatchObject({ repMin: 4 * 3600 });
  });
});

describe("missesLongRun", () => {
  const o = readOutline(reply)!;
  it("asks again when a race has no long run that builds", () => {
    expect(missesLongRun("first half marathon in 12 weeks", o)).toBe(true);
    const withLong = { ...o, days: [...o.days, { name: "Long", exercises: [{ exercise: "Long Run", prescription: "1x45 min", byWeek: ["1x45 min", "1x50 min"] }] }] };
    expect(missesLongRun("first half marathon in 12 weeks", withLong)).toBe(false);
    expect(missesLongRun("get my first pull-up", o)).toBe(false);
  });
});
