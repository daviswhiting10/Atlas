import { describe, expect, it } from "vitest";
import { cardioLabel, setsLabel, summaryLine } from "./format";
import type { ParsedExercise, ParsedWorkout } from "./types";

const ex = (sets: ParsedExercise["sets"], unit: "reps" | "secs" = "reps"): ParsedExercise => ({ exerciseId: null, name: "x", asWritten: "x", unit, sets });
const wo = (o: Partial<ParsedWorkout>): ParsedWorkout => ({ type: "strength", title: "t", estMinutes: null, durationMin: null, rounds: null, exercises: [], missingReps: false, ...o });

describe("the confirmation sheet's wording", () => {
  it("identical sets: sets × reps and the weight", () => {
    expect(setsLabel(ex([{ weight: 135, reps: 8 }, { weight: 135, reps: 8 }, { weight: 135, reps: 8 }, { weight: 135, reps: 8 }]))).toBe("4 × 8 · 135 lb");
    expect(setsLabel(ex([{ weight: 142.5, reps: 5 }]))).toBe("1 × 5 · 142.5 lb");
  });
  it("sets that differ are each written: 'bench 185x8 190x6 195x4'", () => {
    expect(setsLabel(ex([{ weight: 185, reps: 8 }, { weight: 190, reps: 6 }, { weight: 195, reps: 4 }]))).toBe("185×8, 190×6, 195×4");
  });
  it("bodyweight, a hold in seconds, and a set with no reps said", () => {
    expect(setsLabel(ex([{ weight: null, reps: 10 }, { weight: null, reps: 10 }, { weight: null, reps: 10 }]))).toBe("3 × 10");
    expect(setsLabel(ex([{ weight: null, reps: 45 }, { weight: null, reps: 45 }], "secs"))).toBe("2 × 45 sec");
    expect(setsLabel(ex([{ weight: null, reps: null }, { weight: null, reps: null }, { weight: null, reps: null }]))).toBe("3 sets");
    expect(setsLabel(ex([{ weight: 100, reps: 8 }, { weight: 100, reps: null }]))).toBe("100×8, 100×?");
  });
  it("the summary line: strength, circuit with rounds, cardio", () => {
    const one = ex([{ weight: 100, reps: 8 }]);
    expect(summaryLine(wo({ exercises: [one, one, one], estMinutes: 44.6 }))).toBe("3 exercises · ~45 min");
    expect(summaryLine(wo({ exercises: [one] }))).toBe("1 exercise");
    expect(summaryLine(wo({ type: "circuit", rounds: 3, exercises: [one, one, one, one], estMinutes: 25 }))).toBe("3 rounds · 4 exercises · ~25 min");
    expect(summaryLine(wo({ type: "cardio", durationMin: 30 }))).toBe("Cardio · 30 min");
    expect(summaryLine(wo({ type: "cardio", durationMin: 30, estMinutes: 30 }))).toBe("Cardio · 30 min");
    expect(summaryLine(wo({ exercises: [one], durationMin: 50, estMinutes: 40 }))).toBe("1 exercise · 50 min");
    expect(summaryLine(wo({ type: "cardio", estMinutes: 20 }))).toBe("Cardio · ~20 min");
  });
  it("cardio: its row, and the summary with lifts beside it", () => {
    const walk = { activity: "WALK" as const, label: "Walk", minutes: 20, distanceM: null };
    expect(cardioLabel(walk)).toBe("Walk · 20 min");
    expect(cardioLabel({ activity: "RUN", label: "Run", minutes: 30, distanceM: 3219 })).toBe("Run · 30 min · 2 mi");
    expect(cardioLabel({ ...walk, minutes: null })).toBe("Walk");
    const one = ex([{ weight: 185, reps: 8 }]);
    expect(summaryLine(wo({ exercises: [one], cardio: walk, durationMin: 20, estMinutes: 23 }))).toBe("Walk + 1 exercise · ~23 min");
    // A whole length said is shown as said, no ~.
    expect(summaryLine(wo({ exercises: [one], cardio: walk, durationMin: 20, totalMin: 45, estMinutes: 45 }))).toBe("Walk + 1 exercise · 45 min");
    expect(summaryLine(wo({ type: "cardio", durationMin: 30, cardio: { activity: "RUN", label: "Run", minutes: 30, distanceM: 3219 } }))).toBe("Run · 30 min · 2 mi");
  });
});
