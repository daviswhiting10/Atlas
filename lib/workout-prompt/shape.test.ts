import { describe, expect, it } from "vitest";
import { quickSessionFrom, readReply, shapeWorkout } from "./shape";

describe("reading the AI's reply", () => {
  it("takes JSON in a code fence or with text around it", () => {
    expect(readReply('```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(readReply('Here: {"a":1}')).toEqual({ a: 1 });
    expect(readReply("nope")).toBeNull();
  });
});

describe("shaping a workout", () => {
  it("bench 185x8 190x6 195x4 and skullcrushers 3x12: every set as said", () => {
    const r = shapeWorkout({
      type: "strength", title: "Bench and arms", durationMin: null, estMinutes: 15, rounds: null,
      exercises: [
        { name: "bench", unit: "reps", sets: [{ weight: 185, weightUnit: "lb", reps: 8 }, { weight: 190, weightUnit: "lb", reps: 6 }, { weight: 195, weightUnit: "lb", reps: 4 }] },
        { name: "skullcrushers", unit: "reps", sets: [{ weight: null, weightUnit: "lb", reps: 12 }, { weight: null, weightUnit: "lb", reps: 12 }, { weight: null, weightUnit: "lb", reps: 12 }] },
      ],
    });
    expect(r.ok && r.workout.exercises.map((e) => e.sets.map((s) => `${s.weight}x${s.reps}`))).toEqual([["185x8", "190x6", "195x4"], ["nullx12", "nullx12", "nullx12"]]);
    expect(r.ok && r.workout.missingReps).toBe(false);
  });
  it("kilograms become pounds and say so", () => {
    const r = shapeWorkout({ type: "strength", title: "Squat", exercises: [{ name: "squat", unit: "reps", sets: [{ weight: 80, weightUnit: "kg", reps: 5 }] }] });
    expect(r.ok && r.workout.exercises[0].sets[0]).toEqual({ weight: 176.5, reps: 5, from: "80 kg" });
  });
  it("a circuit with no reps said is flagged, nothing invented", () => {
    const three = [{ weight: null, weightUnit: "lb", reps: null }, { weight: null, weightUnit: "lb", reps: null }, { weight: null, weightUnit: "lb", reps: null }];
    const r = shapeWorkout({ type: "circuit", title: "Circuit", rounds: 3, estMinutes: 12, exercises: ["burpees", "box jumps", "kettlebell swings"].map((name) => ({ name, unit: "reps", sets: three })) });
    expect(r.ok && [r.workout.type, r.workout.rounds, r.workout.missingReps, r.workout.estMinutes]).toEqual(["circuit", 3, true, 12]);
  });
  it("cardio: the minutes said, no exercises; without minutes it asks", () => {
    const r = shapeWorkout({ type: "cardio", title: "Bike ride", durationMin: 45, estMinutes: 45, exercises: [] });
    expect(r.ok && [r.workout.type, r.workout.durationMin, r.workout.estMinutes, r.workout.exercises.length]).toEqual(["cardio", 45, 45, 0]);
    expect(shapeWorkout({ type: "cardio", title: "Bike ride", durationMin: null, exercises: [] }).ok).toBe(false);
  });
  it("not a workout: the AI's sentence", () => {
    expect(shapeWorkout({ error: "That isn't a workout." })).toEqual({ ok: false, error: "That isn't a workout." });
  });
});

describe("what Start logging saves", () => {
  it("cardio keeps its minutes; lifting only minutes that were said", () => {
    const base = { title: "Bike ride", rounds: null, missingReps: false };
    expect(quickSessionFrom({ ...base, type: "cardio", estMinutes: 45, durationMin: 45, exercises: [] }, "2026-11-28")).toMatchObject({ title: "Bike ride", durationMin: 45, exercises: [] });
    const lift = quickSessionFrom({ ...base, title: "Bench", type: "strength", estMinutes: 10, durationMin: null, exercises: [{ exerciseId: "x1", name: "Barbell Bench Press", asWritten: "bench", unit: "reps", sets: [{ weight: 185, reps: 8 }] }] }, "2026-11-28");
    expect(lift).toMatchObject({ durationMin: null, exercises: [{ exerciseId: "x1", name: "Barbell Bench Press", sets: [{ weight: 185, reps: 8, band: null }] }] });
  });
});
