import { describe, expect, it } from "vitest";
import { generatePlan, planWeeks, toPrescribedSets, weekVariant, type Prefs } from "./generator";
import { sessionMinutes } from "./prescription";
import { outlineToGrid, type CustomOutline } from "./custom-goal";
import { shapeSheet } from "@/lib/programs/sheet-summary";
import { savedRange } from "@/lib/programs/plan-rules";
import type { PlanWeek } from "@/lib/programs/sheet-plan";
import { fitDay, fitWeeks, type FitExercise } from "./fit";

/** The lengths /start offers (components/athlete/PlanWizard), every day count, every goal. */
const MINUTES = [30, 45, 60, 75] as const;
const DAYS = [1, 2, 3, 4, 5, 6, 7] as const;
const GOALS = ["muscle", "strength", "fat_loss", "general"] as const;
const LEVELS = ["beginner", "intermediate", "advanced"] as const;
const GEAR = ["gym", "dumbbells", "bodyweight"] as const;
const EXTRAS: Partial<Prefs>[] = [{}, { conditioning: true }, { goalText: "bigger glutes and arms" }, { conditions: ["post_rehab"] }];

describe("the rule generator: 60 minutes means 60 minutes", () => {
  it("every day of every week fits the length chosen, by the estimate the person sees", () => {
    let days = 0;
    for (const goal of GOALS)
      for (const minutes of MINUTES)
        for (const daysPerWeek of DAYS)
          for (const experience of LEVELS)
            for (const equipment of GEAR)
              for (const extra of EXTRAS) {
                const plan = generatePlan({ goal, experience, daysPerWeek, equipment, minutes, ...extra });
                for (let week = 1; week <= planWeeks(plan); week++)
                  for (const day of weekVariant(plan, week)) {
                    const shown = sessionMinutes(day.exercises.map(toPrescribedSets));
                    if (shown > minutes) expect.fail(`${JSON.stringify({ goal, experience, daysPerWeek, equipment, minutes, ...extra })} week ${week} ${day.name}: ~${shown} min`);
                    days++;
                  }
              }
    expect(days).toBeGreaterThan(100_000);
  });

  it("trims a 60-minute strength day instead of running it to 85 or 95", () => {
    const plan = generatePlan({ goal: "strength", experience: "intermediate", daysPerWeek: 4, equipment: "gym", minutes: 60 });
    const upper = (week: number) => weekVariant(plan, week)[0];
    expect(sessionMinutes(upper(5).exercises.map(toPrescribedSets))).toBeLessThanOrEqual(60);
    // Main lifts keep their work; the trim takes the accessories first and evens out the extra lifts.
    expect(upper(1).exercises.slice(0, 2).map((e) => e.sets)).toEqual([4, 4]);
    expect(upper(1).exercises.every((e) => e.sets >= 2)).toBe(true);
  });

  it("leaves a day that already fits alone", () => {
    const plan = generatePlan({ goal: "muscle", experience: "intermediate", daysPerWeek: 4, equipment: "gym", minutes: 75 });
    for (const d of plan.days) expect(fitDay(d.exercises, 75)).toBe(d.exercises);
    expect(plan.days[0].exercises).toHaveLength(6);
  });
});

describe("fitDay: the trim order", () => {
  const ex = (role: FitExercise["role"], sets: number, rest = 120, unit: FitExercise["unit"] = "reps", repMax = 10): FitExercise & { name: string } => ({ name: `${role}${sets}`, role, sets, unit, repMin: Math.min(8, repMax), repMax, restSeconds: rest });

  it("accessory sets first, then accessory exercises, then main sets, then extra main lifts", () => {
    const day = [ex("main", 5, 180), ex("main", 5, 180), ex("accessory", 4), ex("accessory", 4)];
    const sets = (m: number) => fitDay(day, m).map((e) => `${e.role[0]}${e.sets}`).join(" ");
    expect(sets(65)).toBe("m5 m5 a4 a4"); // fits: untouched
    expect(sets(60)).toBe("m5 m5 a4 a2"); // the last accessory's sets first
    expect(sets(50)).toBe("m5 m5 a2"); // then accessories
    expect(sets(40)).toBe("m5 m4"); // then the main lifts' sets, evenly
    expect(sets(30)).toBe("m3 m3");
    expect(sets(15)).toBe("m2"); // then the second main lift
  });

  it("keeps core work until the main lifts are at their floor", () => {
    const day = [ex("main", 4, 180), { ...ex("accessory", 3, 45, "secs", 60), name: "Plank" }, ex("accessory", 3)];
    const out = fitDay(day, 30, { core: (e) => e.name === "Plank" });
    expect(out.map((e) => e.name)).toContain("Plank");
  });

  it("shortens a run that is longer than the session, and nothing else", () => {
    const run = [{ ...ex("main", 1, 60, "secs", 90 * 60), repMin: 90 * 60 }];
    const [out] = fitDay(run, 60);
    expect(out.repMax).toBe(55 * 60);
    expect(sessionMinutes([Array.from({ length: 1 }, () => out)])).toBe(60);
  });
});

/** The days as saved, by the same numbers the writer stores (lib/programs/save-sheet-plan). */
const shownDays = (weeks: PlanWeek[]) =>
  weeks.flatMap((w) =>
    w.days.map((d) => ({
      week: w.week,
      name: d.name,
      minutes: sessionMinutes(d.entries.map((e) => Array.from({ length: e.rx.sets }, () => ({ unit: e.rx.unit, repMin: savedRange(e.rx, e.exercise).repMin, repMax: savedRange(e.rx, e.exercise).repMax, restSeconds: e.rest ?? null })))),
      entries: d.entries,
    }))
  );
const weeksOf = (o: CustomOutline) => shapeSheet(outlineToGrid(o), { durationWeeks: o.weeks, trainingDays: null, startAtWeek: 1 }).weeks;

const HALF: CustomOutline = {
  name: "First half marathon",
  weeks: 12,
  note: "",
  days: [
    { name: "Easy Run", exercises: [{ exercise: "Easy Run", prescription: "1x40 min", byWeek: ["1x40 min", "1x45 min", "1x50 min", "1x40 min", "1x55 min", "1x60 min", "1x65 min", "1x50 min", "1x70 min", "1x60 min", "1x45 min", "1x30 min"] }, { exercise: "Strides", prescription: "6x20 sec" }] },
    { name: "Strength", exercises: [{ exercise: "Romanian Deadlift", prescription: "4x6-8" }, { exercise: "Bulgarian Split Squat", prescription: "3x8-10" }, { exercise: "Glute Bridge", prescription: "3x12" }, { exercise: "Calf Raise", prescription: "4x15" }, { exercise: "Dead Bug", prescription: "3x10" }, { exercise: "Side Plank", prescription: "3x45 sec" }, { exercise: "Copenhagen Plank", prescription: "3x30 sec" }] },
    { name: "Tempo", exercises: [{ exercise: "Warm-up Jog", prescription: "1x10 min", notes: "Warm-up, easy" }, { exercise: "Tempo Run", prescription: "1x25 min", byWeek: ["1x20 min", "1x25 min", "1x30 min", "1x20 min", "1x35 min", "1x40 min", "1x40 min", "1x30 min", "1x45 min", "1x40 min", "1x30 min", "1x20 min"] }, { exercise: "Cool-down Jog", prescription: "1x10 min" }] },
    { name: "Long Run", exercises: [{ exercise: "Long Run", prescription: "1x60 min", byWeek: ["1x60 min", "1x70 min", "1x80 min", "1x65 min", "1x90 min", "1x100 min", "1x110 min", "1x85 min", "1x120 min", "1x100 min", "1x75 min", "1x45 min"] }] },
  ],
};

const LIFTING: CustomOutline = {
  name: "First pull-up",
  weeks: 8,
  note: "",
  days: [1, 2, 3].map((n) => ({
    name: `Day ${n}`,
    exercises: [
      { exercise: "Back Squat", prescription: "5x5" },
      { exercise: "Negative Pull-Up", prescription: "5x3", byWeek: ["4x3", "5x3", "5x4", "4x3", "5x5", "6x5", "6x6", "4x4"] },
      { exercise: "Lat Pulldown", prescription: "5x8-10" },
      { exercise: "Dumbbell Row", prescription: "5x10" },
      { exercise: "Face Pull", prescription: "3x15" },
      { exercise: "Hammer Curl", prescription: "3x12" },
      { exercise: "Romanian Deadlift", prescription: "4x8" },
      { exercise: "Push-Up", prescription: "4x12" },
      { exercise: "Hollow Hold", prescription: "4x30 sec" },
    ],
  })),
};

describe("an AI-written plan (custom goal, coach draft): fitted after the AI answers", () => {
  it("the fixtures overshoot as written", () => {
    expect(Math.max(...shownDays(weeksOf(HALF)).map((d) => d.minutes))).toBeGreaterThan(75);
    expect(Math.max(...shownDays(weeksOf(LIFTING)).map((d) => d.minutes))).toBeGreaterThan(75);
  });

  for (const outline of [HALF, LIFTING])
    it(`${outline.name}: every day of every week fits each length offered`, () => {
      for (const minutes of MINUTES) {
        const days = shownDays(fitWeeks(weeksOf(outline), minutes));
        expect(days.length).toBe(outline.weeks * outline.days.length);
        for (const d of days) {
          expect(d.minutes, `${minutes} min, week ${d.week} ${d.name}`).toBeLessThanOrEqual(minutes);
          expect(d.entries.length).toBeGreaterThan(0);
        }
      }
    });

  it("keeps a run day's run (capped to the session) and a lifting day's first lift", () => {
    const fitted = fitWeeks(weeksOf(HALF), 60);
    const long = fitted.map((w) => w.days.find((d) => d.name === "Long Run")!.entries[0].rx.repMax / 60);
    expect(long).toEqual([55, 55, 55, 55, 55, 55, 55, 55, 55, 55, 55, 45]);
    expect(fitted[0].days.find((d) => d.name === "Strength")!.entries[0].exercise).toBe("Romanian Deadlift");
    expect(fitted[0].days.find((d) => d.name === "Tempo")!.entries.map((e) => e.exercise)).toContain("Tempo Run");
  });

  it("leaves a plan that already fits exactly as written", () => {
    const weeks = weeksOf(HALF);
    expect(fitWeeks(weeks, 75).find((w) => w.week === 1)).toEqual(weeks.find((w) => w.week === 1));
  });
});
