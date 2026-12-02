import { describe, expect, it } from "vitest";
import { exerciseKind, workoutKind } from "./workout-kind";

describe("an exercise's kind", () => {
  it("conditioning is cardio, mobility is mobility, anything else is strength", () => {
    expect(exerciseKind(["conditioning"])).toBe("cardio");
    expect(exerciseKind(["mobility"])).toBe("mobility");
    expect(exerciseKind(["chest"])).toBe("strength");
    expect(exerciseKind(null)).toBe("strength");
  });
  it("a plan row the logger treats as cardio is cardio, whatever its muscles: the AI outline's timed runs have no mode and no muscles", () => {
    const timed = (name: string, mode: "STRENGTH" | "CARDIO" = "STRENGTH") => ({ mode, unit: "secs" as const, name });
    for (const n of ["Easy Run", "Long Run", "Tempo Run", "Recovery Jog", "Hill Sprints", "Brisk Walk", "Zone 2 Bike", "Treadmill", "Swim"]) expect(exerciseKind([], timed(n)), n).toBe("cardio");
    expect(exerciseKind(["chest"], { mode: "CARDIO", unit: "reps", name: "Anything" })).toBe("cardio");
    // Timed but not cardio, or cardio-sounding but counted in reps: the muscles decide, as before.
    for (const n of ["Plank", "Farmer's Walk", "Suitcase Carry", "Dead Hang", "Wall Walk", "Bear Crawl"]) expect(exerciseKind([], timed(n)), n).toBe("strength");
    expect(exerciseKind(["quadriceps"], { mode: "STRENGTH", unit: "reps", name: "Walking Lunge" })).toBe("strength");
    expect(exerciseKind(["mobility"], timed("Hip Flexor Stretch"))).toBe("mobility");
  });
});

describe("a run day from an AI outline", () => {
  it("Long Run alone, and Easy Run with strides and a stretch, are cardio days, not strength", () => {
    const row = (name: string, unit: "reps" | "secs", muscles: string[] = []) => ({ kind: exerciseKind(muscles, { mode: "STRENGTH", unit, name }), section: "block:1" });
    expect(workoutKind([row("Long Run", "secs")])).toBe("cardio");
    expect(workoutKind([row("Easy Run", "secs"), row("Strides", "secs"), row("Hamstring Stretch", "secs", ["mobility"])])).toBe("cardio");
    expect(workoutKind([row("Trap Bar Deadlift", "reps", ["hamstrings"]), row("Plank", "secs", ["abdominals"])])).toBe("strength");
  });
});

describe("a workout's kind: what most of its exercises are", () => {
  const ex = (kind: "strength" | "cardio" | "mobility", section: string | null = "block:1") => ({ kind, section });
  it("all strength is strength; all cardio is cardio; all mobility is mobility", () => {
    expect(workoutKind([ex("strength"), ex("strength")])).toBe("strength");
    expect(workoutKind([ex("cardio")])).toBe("cardio");
    expect(workoutKind([ex("mobility"), ex("mobility")])).toBe("mobility");
  });
  it("the majority wins", () => {
    expect(workoutKind([ex("strength"), ex("cardio"), ex("cardio")])).toBe("cardio");
  });
  it("a tie goes to the first exercise", () => {
    expect(workoutKind([ex("cardio"), ex("strength")])).toBe("cardio");
    expect(workoutKind([ex("mobility"), ex("strength")])).toBe("mobility");
  });
  it("a warm-up or cool-down doesn't decide while there is main work", () => {
    expect(workoutKind([ex("cardio", "warmup"), ex("mobility", "cooldown"), ex("strength")])).toBe("strength");
  });
  it("only warm-up and cool-down: they decide; nothing at all: strength", () => {
    expect(workoutKind([ex("mobility", "warmup")])).toBe("mobility");
    expect(workoutKind([])).toBe("strength");
  });
  it("an exercise with no kind counts as strength", () => {
    expect(workoutKind([{ section: "block:1" }])).toBe("strength");
  });
});
