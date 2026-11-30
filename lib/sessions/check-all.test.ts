import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { bulkConfirmText, bulkIndices, checkAllText, exerciseBulk, missingWeight, missingWeightText, needsWeight, queueBulk, setRanges, workoutBulk } from "./check-all";
import { pendingKey, readPending } from "./pending";

const mem = () => {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => void m.set(k, v), removeItem: (k: string) => void m.delete(k) } as unknown as Storage;
};

describe("exercise Check all", () => {
  it("all unticked: ticks every set, in order", () => {
    expect(exerciseBulk([false, false, false])).toBe("check");
    expect(bulkIndices([false, false, false], "check")).toEqual([0, 1, 2]);
  });
  it("some ticked: ticks only the unticked ones", () => {
    expect(exerciseBulk([true, false, true, false])).toBe("check");
    expect(bulkIndices([true, false, true, false], "check")).toEqual([1, 3]);
  });
  it("skips a set that can't be logged yet (no reps)", () => {
    expect(bulkIndices([false, false, false], "check", [true, false, true])).toEqual([0, 2]);
  });
  it("all ticked: the button flips to Uncheck all and un-ticks every set", () => {
    expect(exerciseBulk([true, true])).toBe("uncheck");
    expect(bulkIndices([true, true], "uncheck")).toEqual([0, 1]);
  });
  it("no sets: no button", () => expect(exerciseBulk([])).toBeNull());
});

describe("workout Check all", () => {
  it("counts the unticked sets for the confirm", () => {
    expect(workoutBulk([[false, false, false], [true, false], [false]])).toEqual({ mode: "check", count: 5 });
    expect(checkAllText(14)).toBe("Check all 14 sets?");
    expect(checkAllText(1)).toBe("Check all 1 set?");
    expect(bulkConfirmText("uncheck", 14)).toBe("Uncheck all 14 sets?");
    expect(bulkConfirmText("uncheck", 1)).toBe("Uncheck all 1 set?");
    expect(bulkConfirmText("check", 3)).toBe("Check all 3 sets?");
  });
  it("mixed: only the unticked are counted", () => {
    expect(workoutBulk([[true, true], [true, false]])).toEqual({ mode: "check", count: 1 });
  });
  it("everything ticked: Uncheck all", () => {
    expect(workoutBulk([[true], [true, true]])).toEqual({ mode: "uncheck", count: 3 });
  });
  it("nothing to check", () => expect(workoutBulk([[], []])).toBeNull());
});

describe("offline: the bulk tick is kept on the phone in set order, and Uncheck all replaces it", () => {
  it("queues every set, then un-ticks them", () => {
    const st = mem();
    const sets = [1, 2, 3].map((n) => ({ aweId: "a1", setNumber: n, done: true, weight: 100, reps: 8 }));
    queueBulk(st, "w1", sets, 1_000);
    const p = readPending(st, "w1", 2_000);
    expect(Object.keys(p)).toEqual(["a1:1", "a1:2", "a1:3"]);
    expect(Object.values(p).every((t) => t.done && t.weight === 100 && t.reps === 8)).toBe(true);
    expect(p[pendingKey("a1", 1)].at).toBeLessThan(p[pendingKey("a1", 3)].at);
    queueBulk(st, "w1", sets.map((x) => ({ ...x, done: false })), 3_000);
    const q = readPending(st, "w1", 4_000);
    expect(Object.values(q).every((t) => t.done === false)).toBe(true);
  });  it("keeps per hand with the tick, so a reload sends it again", () => {
    const st = mem();
    queueBulk(st, "w1", [{ aweId: "a1", setNumber: 1, done: true, weight: 15, reps: 12, implements: 2 }], 1_000);
    expect(readPending(st, "w1", 2_000)[pendingKey("a1", 1)].implements).toBe(2);
  });
});

describe("both loggers", () => {
  const athlete = readFileSync(new URL("../../components/athlete/WorkoutLogger.tsx", import.meta.url), "utf8");
  const coach = readFileSync(new URL("../../app/(dashboard)/clients/[id]/log/WorkoutLogger.tsx", import.meta.url), "utf8");
  const ui = readFileSync(new URL("../../components/logger/check-all.tsx", import.meta.url), "utf8");
  it.each([["athlete", athlete], ["coach", coach]])("%s: guarded by the settle window, quiet, one rest start", (_, src) => {
    expect(src).toMatch(/function bulkOne[\s\S]{0,80}if \(!settled\(\)\) return/);
    expect(src).toMatch(/function bulkAll[\s\S]{0,80}if \(!settled\(\)\) return/);
    expect(src).toContain("queueBulk(");
    const fn = src.slice(src.indexOf("function applyBulk"), src.indexOf("function bulkOne"));
    expect(fn).not.toMatch(/toast/);
    expect((fn.match(/afterChange\(|setLastSetAt\(Date\.now\(\)\)/g) ?? []).length).toBe(1);
  });
  it("the confirm sheet ignores a tap in its first 400 ms", () => {
    expect(ui).toMatch(/performance\.now\(\) - openedAt\.current > 400/);
    expect(ui).toContain("ready() && onConfirm()");
  });
  it("the button is 44 px, has an instant pressed state and no animation", () => {
    expect(ui).toContain("min-h-11");
    expect(ui).toContain("transition-none");
    expect(ui).toContain("active:bg-");
  });
  it("sits in the Add set row of both loggers, not in the tick column", () => {
    expect(athlete.match(/CheckAllButton/g)!.length).toBeGreaterThanOrEqual(2);
    expect(coach.match(/<CheckAllButton/g)!.length).toBe(2);
  });
  it("the whole-workout option is in the ⋯ menu, and both directions ask first with the count", () => {
    for (const src of [athlete, coach]) {
      expect(src).toContain("setConfirmAll({ mode: wb.mode, count: wb.count })");
      expect(src).not.toContain('bulkAll("uncheck"))');
      expect(src).toContain("bulkAll(mode)");
    }
  });
  it("the coach logger shows a carried-down weight muted too", () => {
    expect(coach).toContain("muted={!entry.completed && filled.has(entry.uid)}");
  });
  it("the athlete header keeps 12 px between back, switcher, Finish and ⋯ (a thumb can't hit the wrong one)", () => {
    expect(athlete).toMatch(/<div className="flex items-center gap-3">\s*<button[\s\S]{0,120}aria-label="Back to Today"/);
    expect(athlete).toContain('className="press h-11 shrink-0 rounded-full px-3 text-[15px] font-semibold text-signal');
  });
  it("the coach row keeps its labels on one line at 360 px: nowrap, no icon on Check all, small icons dropped when narrow", () => {
    expect(ui).toContain("whitespace-nowrap");
    expect(ui).not.toContain("lucide-react");
    expect(coach).toContain("max-[400px]:hidden");
    expect(coach).toContain("max-[380px]:hidden");
  });
});

describe("a weighted lift is never ticked with a blank weight", () => {
  type Ex = { name: string; needsWeight: boolean; w: Array<number | null | "band"> };
  const blank = (ex: Ex, i: number) => ex.w[i] == null;
  const bench: Ex = { name: "Bench Press", needsWeight: true, w: [null, null, null] };

  it("a blank on a loaded lift is skipped and named; the other sets still tick", () => {
    const row: Ex = { name: "Barbell Row", needsWeight: true, w: [135, null, 135] };
    const out = missingWeight([{ ex: row, idx: [0, 1, 2] }], blank);
    expect(out.groups).toEqual([{ ex: row, idx: [0, 2] }]);
    expect(out.held).toEqual([{ ex: row, idx: [1] }]);
    expect(out.message).toBe("Enter a weight for Barbell Row set 2 first");
  });
  it("every set blank: nothing ticks, and the line lists the range", () => {
    const out = missingWeight([{ ex: bench, idx: [0, 1, 2] }], blank);
    expect(out.groups).toEqual([]);
    expect(out.message).toBe("Enter a weight for Bench Press sets 1–3 first");
  });
  it("BW (0) and a band on a loaded lift still tick", () => {
    const dips: Ex = { name: "Dips", needsWeight: true, w: [0, "band", 25] };
    expect(missingWeight([{ ex: dips, idx: [0, 1, 2] }], blank)).toEqual({ groups: [{ ex: dips, idx: [0, 1, 2] }], held: [], message: null });
  });
  it("a lift with no sign of a weight is unaffected by a blank", () => {
    const plank: Ex = { name: "Plank", needsWeight: false, w: [null, null] };
    expect(missingWeight([{ ex: plank, idx: [0, 1] }], blank)).toEqual({ groups: [{ ex: plank, idx: [0, 1] }], held: [], message: null });
  });
  it("the whole workout: the first lift is named, the others counted, and the rest tick", () => {
    const plank: Ex = { name: "Plank", needsWeight: false, w: [null] };
    const curl: Ex = { name: "Curl", needsWeight: true, w: [null, 20] };
    const press: Ex = { name: "Press", needsWeight: true, w: [null] };
    const out = missingWeight([{ ex: bench, idx: [0, 1, 2] }, { ex: plank, idx: [0] }, { ex: curl, idx: [0, 1] }, { ex: press, idx: [0] }], blank);
    expect(out.groups).toEqual([{ ex: plank, idx: [0] }, { ex: curl, idx: [1] }]);
    expect(out.message).toBe("Enter a weight for Bench Press sets 1–3 and 2 more exercises first");
    expect(missingWeightText([{ name: "Bench Press", idx: [0] }, { name: "Curl", idx: [0] }])).toBe("Enter a weight for Bench Press set 1 and 1 more exercise first");
  });
  it("asks only where there is a sign of a weight", () => {
    const lift = (name: string, equipment: string | null, more: Partial<Parameters<typeof needsWeight>[0]> = {}) =>
      needsWeight({ loaded: true, name, equipment, prescribedWeight: false, everWeighted: false, ...more });
    // Named or equipped as weighted.
    expect(lift("Barbell Bench Press", "other")).toBe(true);
    expect(lift("Incline Press", "dumbbell")).toBe(true);
    expect(lift("Lat Pulldown", "cable")).toBe(true);
    expect(lift("Leg Press", "machine")).toBe(true);
    expect(lift("Goblet Squat", "kettlebells")).toBe(true);
    expect(lift("EZ-Bar Curl", "other")).toBe(true);
    expect(lift("Trap Bar Deadlift", null)).toBe(true);
    expect(lift("Smith Squat", "other")).toBe(true);
    expect(lift("Plate Front Raise", "other")).toBe(true);
    expect(lift("Row", "other", { tool: "cable" })).toBe(true);
    // A weight prescribed, or logged before.
    expect(lift("Hip Thrust", "other", { prescribedWeight: true })).toBe(true);
    expect(lift("Bench", "other", { everWeighted: true })).toBe(true);
    // No sign: bodyweight work with a custom equipment label, and things that aren't free weights.
    for (const [n, e] of [["Bird Dog", "other"], ["Scapular Wall Slides", "other"], ["Depth Drop", "other"], ["Push up on bar", "other"], ["Sled Push", "sled"], ["Band Pull-Apart", "bands"], ["Med Ball Slam", "medicine ball"], ["Farmer Carry", "other"], ["Template Lunge", null]] as Array<[string, string | null]>)
      expect(lift(n, e)).toBe(false);
    // No weight field: never asked, whatever the name says.
    expect(needsWeight({ loaded: false, name: "Barbell Hold", equipment: "barbell", prescribedWeight: true, everWeighted: true })).toBe(false);
  });
  it("set ranges read as words", () => {
    expect(setRanges([1])).toBe("set 2");
    expect(setRanges([0, 1, 2])).toBe("sets 1–3");
    expect(setRanges([0, 2, 3])).toBe("sets 1, 3–4");
    expect(setRanges([3, 0])).toBe("sets 1, 4");
  });
  it("both loggers guard the single tick, Check all and Mark remaining with it", () => {
    for (const f of ["components/athlete/WorkoutLogger.tsx", "app/(dashboard)/clients/[id]/log/WorkoutLogger.tsx"]) {
      const src = readFileSync(new URL(`../../${f}`, import.meta.url), "utf8");
      expect(src).toMatch(/function checkBulk[\s\S]{0,200}missingWeight\(all,/);
      expect(src).toMatch(/function bulkOne[\s\S]{0,400}checkBulk\(/);
      expect(src).toMatch(/function bulkAll[\s\S]{0,500}checkBulk\(groups\)/);
      expect(src).toContain("missingWeight([{ ex, idx: [");
      expect(src).toContain("if (groups.length && !checkBulk(groups)) return;");
      // The one line offers BW; unticking never goes through it.
      expect(src).toContain('label: "Log as bodyweight"');
      expect(src).not.toMatch(/mode === "uncheck"[^\n]*checkBulk/);
    }
  });
});
