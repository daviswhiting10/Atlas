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

describe("cardio beside lifts, or alone", () => {
  const bench = { name: "bench", unit: "reps", sets: [{ weight: 185, weightUnit: "lb", reps: 8 }] };
  it("20 minute walk then bench 185x8: both kept, the walk never an exercise; its minutes are the session's", () => {
    const r = shapeWorkout({ type: "strength", title: "Walk and bench", durationMin: null, estMinutes: 23, rounds: null, exercises: [bench], cardio: { activity: "walk", label: "Walk", minutes: 20, distance: null, distanceUnit: "mi" } });
    expect(r.ok && r.workout).toMatchObject({ type: "strength", durationMin: 20, estMinutes: 23, cardio: { activity: "WALK", label: "Walk", minutes: 20, distanceM: null } });
    expect(r.ok && r.workout.exercises.map((e) => e.asWritten)).toEqual(["bench"]);
    // An estimate of the walk's minutes alone is raised to the walk plus the set; a length said for it all wins.
    const low = shapeWorkout({ type: "strength", title: "Walk and bench", estMinutes: 20, exercises: [bench], cardio: { activity: "walk", minutes: 20 } });
    expect(low.ok && low.workout.estMinutes).toBe(23);
    const walkSaid = shapeWorkout({ type: "strength", title: "Walk and bench", durationMin: 20, estMinutes: 20, exercises: [bench], cardio: { activity: "walk", minutes: 20 } });
    expect(walkSaid.ok && [walkSaid.workout.durationMin, walkSaid.workout.estMinutes]).toEqual([20, 23]);
    const said = shapeWorkout({ type: "circuit", title: "Walk and circuit", durationMin: 45, estMinutes: 30, rounds: 2, exercises: [bench], cardio: { activity: "walk", minutes: 20 } });
    expect(said.ok && [said.workout.durationMin, said.workout.estMinutes]).toEqual([20, 45]);
  });
  it("the whole length: kept only when said for it all, never the estimate and never the walk's minutes said again", () => {
    const cardio = { activity: "walk", minutes: 20 };
    const said = shapeWorkout({ type: "circuit", title: "Walk and circuit", durationMin: 45, estMinutes: 30, rounds: 2, exercises: [bench], cardio });
    expect(said.ok && [said.workout.totalMin, said.workout.durationMin]).toEqual([45, 20]);
    const none = shapeWorkout({ type: "strength", title: "Walk and bench", durationMin: null, estMinutes: 40, exercises: [bench], cardio });
    expect(none.ok && none.workout.totalMin).toBeNull();
    const echo = shapeWorkout({ type: "strength", title: "Walk and bench", durationMin: 20, estMinutes: 23, exercises: [bench], cardio });
    expect(echo.ok && echo.workout.totalMin).toBeNull();
    // Lifts alone or cardio alone: durationMin already is the whole length.
    const lift = shapeWorkout({ type: "strength", title: "Bench", durationMin: 50, exercises: [bench], cardio: null });
    expect(lift.ok && [lift.workout.totalMin, lift.workout.durationMin]).toEqual([null, 50]);
    const run = shapeWorkout({ type: "cardio", title: "Run", durationMin: 30, exercises: [], cardio: { activity: "run", minutes: 30 } });
    expect(run.ok && run.workout.totalMin).toBeNull();
  });
  it("a reply of type cardio with lifts is still the lifts' type", () => {
    const r = shapeWorkout({ type: "cardio", title: "Run and bench", exercises: [bench], cardio: { activity: "run", minutes: 30 } });
    expect(r.ok && [r.workout.type, r.workout.cardio?.activity, r.workout.cardio?.label]).toEqual(["strength", "RUN", "Run"]);
  });
  it("30 minute run, 2 miles: cardio with its kind, minutes and distance in metres", () => {
    const r = shapeWorkout({ type: "cardio", title: "Run", durationMin: null, estMinutes: 30, exercises: [], cardio: { activity: "run", label: "Run", minutes: 30, distance: 2, distanceUnit: "mi" } });
    expect(r.ok && r.workout).toMatchObject({ type: "cardio", durationMin: 30, estMinutes: 30, exercises: [], cardio: { activity: "RUN", minutes: 30, distanceM: 3219 } });
  });
  it("a bike ride is OTHER cardio named Bike (the cardio sheet's way); minutes said for the whole count", () => {
    const r = shapeWorkout({ type: "cardio", title: "Bike ride", durationMin: 45, exercises: [], cardio: { activity: "other", label: "Bike", minutes: null, distance: null } });
    expect(r.ok && r.workout).toMatchObject({ durationMin: 45, cardio: { activity: "OTHER", label: "Bike", minutes: 45 } });
  });
  it("lifts only: no cardio", () => {
    const r = shapeWorkout({ type: "strength", title: "Bench", exercises: [bench], cardio: null });
    expect(r.ok && r.workout.cardio).toBeNull();
  });
  it("a reply of the old shape (no cardio field) still reads: lifts have none, cardio is named by its title", () => {
    const lift = shapeWorkout({ type: "strength", title: "Bench", durationMin: 50, exercises: [bench] });
    expect(lift.ok && [lift.workout.cardio, lift.workout.durationMin]).toEqual([null, 50]);
    const walk = shapeWorkout({ type: "cardio", title: "Walk", durationMin: 30, exercises: [] });
    expect(walk.ok && walk.workout.cardio).toEqual({ activity: "WALK", label: "Walk", minutes: 30, distanceM: null });
    const bike = shapeWorkout({ type: "cardio", title: "Bike ride", durationMin: 45, exercises: [] });
    expect(bike.ok && bike.workout.cardio).toMatchObject({ activity: "OTHER", label: "Bike" });
  });
  it("cardio alone with no minutes still asks for them", () => {
    expect(shapeWorkout({ type: "cardio", title: "Run", exercises: [], cardio: { activity: "run", minutes: null, distance: 2 } }).ok).toBe(false);
  });
});

describe("what Start logging saves", () => {
  it("mixed: the cardio's kind, minutes and distance on the session, the lifts as sets", () => {
    const w = { type: "strength" as const, title: "Walk and bench", estMinutes: 23, durationMin: 20, rounds: null, missingReps: false, cardio: { activity: "WALK" as const, label: "Walk", minutes: 20, distanceM: null }, exercises: [{ exerciseId: "x1", name: "Barbell Bench Press", asWritten: "bench", unit: "reps" as const, sets: [{ weight: 185, reps: 8 }] }] };
    expect(quickSessionFrom(w, "2026-11-30")).toMatchObject({ durationMin: 20, activity: "WALK", distanceM: null, exercises: [{ exerciseId: "x1", sets: [{ weight: 185, reps: 8, band: null }] }] });
    const run = { ...w, type: "cardio" as const, title: "Run", durationMin: 30, estMinutes: 30, exercises: [], cardio: { activity: "RUN" as const, label: "Run", minutes: 30, distanceM: 3219 } };
    expect(quickSessionFrom(run, "2026-11-30")).toMatchObject({ durationMin: 30, activity: "RUN", distanceM: 3219, exercises: [] });
    expect(quickSessionFrom({ ...w, cardio: null }, "2026-11-30")).toMatchObject({ activity: null, distanceM: null });
  });
  it("mixed with a length said: the whole length beside the walk's minutes; the words as typed, trimmed and capped", () => {
    const w = { type: "circuit" as const, title: "Walk and circuit", estMinutes: 45, durationMin: 20, totalMin: 45, rounds: 2, missingReps: false, prompt: "  45 minutes: walked 20 minutes, then 2 rounds  ", cardio: { activity: "WALK" as const, label: "Walk", minutes: 20, distanceM: null }, exercises: [{ exerciseId: "x1", name: "Lat Pulldown", asWritten: "lat pulldown", unit: "reps" as const, sets: [{ weight: 90, reps: 10 }] }] };
    expect(quickSessionFrom(w, "2026-11-30")).toMatchObject({ durationMin: 20, totalMin: 45, activity: "WALK", promptText: "45 minutes: walked 20 minutes, then 2 rounds" });
    expect(quickSessionFrom({ ...w, prompt: "x".repeat(2500) }, "2026-11-30").promptText).toHaveLength(2000);
    // No length said: none kept (the estimate is not a fact). No words (an older client): nothing sent.
    const est = quickSessionFrom({ ...w, totalMin: null, prompt: undefined }, "2026-11-30");
    expect(est.totalMin).toBeNull();
    expect("promptText" in est).toBe(false);
    // Lifts alone: no whole length apart from durationMin, even if one came along.
    expect(quickSessionFrom({ ...w, cardio: null, durationMin: 45 }, "2026-11-30")).toMatchObject({ durationMin: 45, totalMin: null });
  });
  it("cardio keeps its minutes; lifting only minutes that were said", () => {
    const base = { title: "Bike ride", rounds: null, missingReps: false };
    expect(quickSessionFrom({ ...base, type: "cardio", estMinutes: 45, durationMin: 45, exercises: [] }, "2026-11-28")).toMatchObject({ title: "Bike ride", durationMin: 45, exercises: [] });
    const lift = quickSessionFrom({ ...base, title: "Bench", type: "strength", estMinutes: 10, durationMin: null, exercises: [{ exerciseId: "x1", name: "Barbell Bench Press", asWritten: "bench", unit: "reps", sets: [{ weight: 185, reps: 8 }] }] }, "2026-11-28");
    expect(lift).toMatchObject({ durationMin: null, exercises: [{ exerciseId: "x1", name: "Barbell Bench Press", sets: [{ weight: 185, reps: 8, band: null }] }] });
  });
});
