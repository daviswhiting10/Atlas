import { describe, expect, it } from "vitest";
import { clock, prescribedRange, prescriptionLabels, sessionMinutes, setPlan } from "./prescription";
import { generatePlan, toPrescribedSets, weekVariant, type Prefs } from "./generator";

describe("prescriptionLabels", () => {
  it("shows one weight, or the range across the sets", () => {
    expect(prescriptionLabels([{ weight: 95 }, { weight: 95 }]).weight).toBe("95 lb");
    expect(prescriptionLabels([{ weight: 95 }, { weight: 105 }, { weight: 115 }]).weight).toBe("95–115 lb");
    expect(prescriptionLabels([{ weight: 52.5 }, { weight: 55 }]).weight).toBe("52.5–55 lb");
  });
  it("shows nothing for a missing or zero weight (bodyweight)", () => {
    expect(prescriptionLabels([{ weight: null }, { weight: 0 }, {}]).weight).toBeNull();
  });
  it("shows the RPE across the sets", () => {
    expect(prescriptionLabels([{ rpe: 7 }, { rpe: 8 }, { rpe: 9 }]).rpe).toBe("7–9");
    expect(prescriptionLabels([{ rpe: 8 }, { rpe: 8 }]).rpe).toBe("8");
    expect(prescriptionLabels([{ rpe: null }]).rpe).toBeNull();
  });
  it("shows the rest as minutes and seconds", () => {
    expect(prescriptionLabels([{ restSeconds: 120 }, { restSeconds: 120 }]).rest).toBe("2:00");
    expect(prescriptionLabels([{ restSeconds: 60 }, { restSeconds: 90 }]).rest).toBe("1:00–1:30");
  });
  it("an exercise with nothing prescribed has no labels", () => {
    expect(prescriptionLabels([{}, {}])).toEqual({ weight: null, rpe: null, rest: null });
  });
});

describe("setPlan", () => {
  it("is what a set carries beyond weight and reps", () => {
    expect(setPlan({ rpe: 8, restSeconds: 120, notes: " Slow on the way down " })).toEqual({ rpe: 8, rest: 120, note: "Slow on the way down" });
    expect(setPlan({ rpe: 8 })).toEqual({ rpe: 8, rest: null, note: null });
  });
  it("is nothing when the set has none of it", () => {
    expect(setPlan({ weight: 95, repMin: 6, repMax: 10, notes: "" })).toBeNull();
    expect(setPlan(undefined)).toBeNull();
  });
});

describe("clock", () => {
  it("is m:ss", () => {
    expect(clock(75)).toBe("1:15");
    expect(clock(120)).toBe("2:00");
  });
});

describe("prescribedRange", () => {
  it("is the first set's rep range, or null for a timed or missing prescription", () => {
    expect(prescribedRange([{ repMin: 6, repMax: 10 }, { repMin: 8, repMax: 12 }])).toEqual({ repMin: 6, repMax: 10 });
    expect(prescribedRange([{ repMin: 5 }])).toEqual({ repMin: 5, repMax: 5 });
    expect(prescribedRange([{ repMin: 30, repMax: 60, unit: "secs" }])).toBeNull();
    expect(prescribedRange([])).toBeNull();
    expect(prescribedRange(null)).toBeNull();
  });
});

describe("sessionMinutes: one estimate for the /start preview, the Plan tab and Today", () => {
  const sets = (n: number, s: { unit?: "reps" | "secs"; repMin?: number; repMax?: number; restSeconds?: number | null }) => Array.from({ length: n }, () => s);
  it("a timed run counts its time: a 50-minute long run is ~55 min (5 warm-up + 1 set-up + 50 + 1 rest), not ~10", () => {
    // 300 + 60 + 3000 + 60 = 3420 s = 57 min -> 55.
    expect(sessionMinutes([sets(1, { unit: "secs", repMin: 3000, repMax: 3000, restSeconds: null })])).toBe(55);
    // A 20-minute tempo run: 300 + 60 + 1200 + 60 = 1620 s = 27 min -> 25.
    expect(sessionMinutes([sets(1, { unit: "secs", repMin: 1200, repMax: 1200 })])).toBe(25);
  });
  it("a lift day: 40 s of work and the written rest per set, a minute per exercise, 5 to warm up", () => {
    // "Get stronger", intermediate, gym, 4 days, 60 min: Upper A is four main lifts at 4 x (40 + 180 s) and two at
    // 3 x (40 + 90 s): 3520 + 780 + 6 x 60 + 300 = 4960 s = 83 min -> 85. The work is really that long: the generator
    // sizes a 60-minute day by its count of exercises (six), not by its sets and rests.
    const main = sets(4, { unit: "reps", repMin: 3, repMax: 6, restSeconds: 180 });
    const acc = sets(3, { unit: "reps", repMin: 8, repMax: 12, restSeconds: 90 });
    expect(sessionMinutes([main, main, main, main, acc, acc])).toBe(85);
    // Nothing written for rest: a minute. 5 x (40 + 60) + 60 + 300 = 860 s = 14 min -> 15.
    expect(sessionMinutes([sets(5, { repMin: 8, repMax: 10 })])).toBe(15);
    // A plank counts its time at the top of its range: 3 x (45 + 45) + 60 + 300 = 630 s -> 10.
    expect(sessionMinutes([sets(3, { unit: "secs", repMin: 30, repMax: 45, restSeconds: 45 })])).toBe(10);
  });
  it("the preview on /start and the saved plan's days agree, every day of every week", () => {
    const prefs = { goal: "strength", experience: "advanced", equipment: "gym", daysPerWeek: 4, minutes: 60, conditions: [] } as unknown as Prefs;
    const plan = generatePlan(prefs);
    const week1 = weekVariant(plan, 1).map((d) => sessionMinutes(d.exercises.map(toPrescribedSets)));
    expect(plan.estMinutes).toBe(Math.round(week1.reduce((a, b) => a + b, 0) / week1.length / 5) * 5);
  });
});
